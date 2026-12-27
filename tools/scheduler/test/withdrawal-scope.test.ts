import { describe, expect, it } from "vitest";
import { withdrawalScopeGate } from "../src/gates/withdrawal-scope.ts";

const design = (children: string[], body = "Body\n") => `# D\n\n${body}\n## Children\n\n${children.join("\n")}\n`;
const planned = (slug: string, issue: number) => `- planned: ${slug}\n  title: T\n  brief: B\n  issue: #${issue}`;
const file = (n: number, slug: string, issue: number) => `- \`specs/${n}-${slug}/spec.md\` (issue #${issue})`;

function run(opts: { files: Record<string, [string | null, string | null]>; changes: [string, string][]; judge?: string[] }) {
  const t = (i: 0 | 1) => (p: string) => opts.files[p]?.[i] ?? null;
  return withdrawalScopeGate(7, opts.changes.map(([status, path]) => ({ status, path })), t(0), t(1), opts.judge);
}

describe("withdrawal scope (spec 541 AC-4)", () => {
  it("admits a removed planned bullet in a design under docs/designs/", () => {
    const r = run({ files: { "docs/designs/a.md": [design([planned("x", 7)]), design([])] }, changes: [["M", "docs/designs/a.md"]] });
    expect(r.ok).toBe(true);
  });
  it("admits a Children-only change in a top design and refuses one outside Children", () => {
    const ok = run({ files: { "docs/product-spec.md": [design([planned("x", 7)]), design([])] }, changes: [["M", "docs/product-spec.md"]] });
    expect(ok.ok).toBe(true);
    const bad = run({ files: { "docs/product-spec.md": [design([], "a\n"), design([], "b\n")] }, changes: [["M", "docs/product-spec.md"]] });
    expect(bad).toEqual({ ok: false, violations: ["docs/product-spec.md: changes outside its Children section"] });
  });
  it("admits the deleted files of a withdrawn file bullet's spec, nested too", () => {
    const r = run({
      files: { "docs/designs/a.md": [design([file(500, "x", 7)]), design([])] },
      changes: [["M", "docs/designs/a.md"], ["D", "specs/500-x/spec.md"], ["D", "specs/500-x/extra/notes.md"]],
    });
    expect(r.ok).toBe(true);
  });
  it("refuses a deleted spec whose file bullet the diff keeps, or belongs to another issue", () => {
    const kept = run({
      files: { "docs/designs/a.md": [design([file(500, "x", 7)]), design([file(500, "x", 7)])] },
      changes: [["M", "docs/designs/a.md"], ["D", "specs/500-x/spec.md"]],
    });
    expect(kept.ok).toBe(false);
    const other = run({
      files: { "docs/designs/a.md": [design([file(500, "x", 8)]), design([])] },
      changes: [["M", "docs/designs/a.md"], ["D", "specs/500-x/spec.md"]],
    });
    expect(other.ok).toBe(false);
  });
  it("refuses a new file, a modified spec file, a sibling directory with a similar name and other paths", () => {
    const files = { "docs/designs/a.md": [design([file(500, "x", 7)]), design([])] as [string, string] };
    const r = run({ files, changes: [["M", "docs/designs/a.md"], ["D", "specs/500-x/spec.md"], ["M", "specs/500-x/other.md"], ["D", "specs/500-xy/spec.md"], ["A", "docs/designs/new.md"], ["M", "tools/a.ts"]] });
    expect(r).toEqual({ ok: false, violations: [
      "specs/500-x/other.md: a withdrawn spec's files are deleted, not changed",
      "specs/500-xy/spec.md: outside the withdrawal scope",
      "docs/designs/new.md: a withdrawal adds or removes no design file",
      "tools/a.ts: outside the withdrawal scope",
    ] });
  });
  it("judges only the paths asked for, with the whole diff as context", () => {
    const files = { "docs/designs/a.md": [design([file(500, "x", 7)]), design([])] as [string, string] };
    const changes: [string, string][] = [["M", "docs/designs/a.md"], ["D", "specs/500-x/spec.md"]];
    expect(run({ files, changes, judge: ["specs/500-x/spec.md"] }).ok).toBe(true);
    expect(run({ files, changes, judge: ["tools/a.ts"] }).ok).toBe(true);
  });
});
