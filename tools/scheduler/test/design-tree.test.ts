import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkUniqueNumbers, checkDesignTree, designTreeReport, loadDesignTree } from "../src/gates/design-tree.ts";
import { childMarker } from "../src/children/markers.ts";
import type { IssueData } from "../src/types.ts";
import { SPLIT_BOT, SPLIT_D, SPLIT_ROOT, splitIssues } from "./helpers/split-tree.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const tree = (o: Record<string, string>) => new Map(Object.entries(o));
const ok = {
  "docs/charter.md": "# Charter\n",
  "docs/delivery-system-design.md": "Parent: docs/charter.md\n## Children\n- `docs/designs/console.md`\n",
  "docs/product-spec.md": "Parent: docs/charter.md\n## Children\n",
  "docs/designs/console.md":
    "Parent: docs/delivery-system-design.md\n## Children\n- `specs/010-a/spec.md`\n- `specs/011-b/spec.md`\n",
  "specs/010-a/spec.md": "Parent: docs/designs/console.md\n",
  "specs/011-b/spec.md": "Parent: docs/designs/console.md\n",
};

describe("checkDesignTree", () => {
  it("accepts a valid tree", () => expect(checkDesignTree(tree(ok))).toEqual([]));

  it("flags a dangling parent", () => {
    const errs = checkDesignTree(tree({ ...ok, "specs/011-b/spec.md": "Parent: docs/designs/nope.md\n" }));
    expect(errs.join()).toMatch(/specs\/011-b\/spec.md.*docs\/designs\/nope.md/);
  });

  it("flags a file with no Parent", () => {
    const errs = checkDesignTree(tree({ ...ok, "specs/011-b/spec.md": "no parent\n" }));
    expect(errs.join()).toMatch(/specs\/011-b\/spec.md: no Parent/);
  });

  it("flags a child its parent does not list", () => {
    const errs = checkDesignTree(tree({ ...ok, "specs/012-c/spec.md": "Parent: docs/designs/console.md\n" }));
    expect(errs.join()).toMatch(/specs\/012-c\/spec.md.*not listed/);
  });

  it("flags a listed child that names another parent", () => {
    const errs = checkDesignTree(tree({ ...ok, "specs/011-b/spec.md": "Parent: docs/product-spec.md\n" }));
    expect(errs.join()).toMatch(/docs\/designs\/console.md.*specs\/011-b\/spec.md.*names/);
  });

  it("flags a listed child that does not exist", () => {
    const errs = checkDesignTree(
      tree({ ...ok, "docs/designs/console.md": ok["docs/designs/console.md"] + "- `specs/013-d/spec.md`\n" }),
    );
    expect(errs.join()).toMatch(/specs\/013-d\/spec.md.*does not exist/);
  });

  it("flags a sub-design with one child", () => {
    const errs = checkDesignTree(
      tree({ ...ok, "docs/designs/console.md": "Parent: docs/delivery-system-design.md\n## Children\n- `specs/010-a/spec.md`\n" }),
    );
    expect(errs.join()).toMatch(/docs\/designs\/console.md.*at least two/);
  });

  it("flags a cycle", () => {
    const errs = checkDesignTree(
      tree({
        ...ok,
        "docs/designs/a.md": "Parent: docs/designs/b.md\n## Children\n- `docs/designs/b.md`\n- `specs/010-a/spec.md`\n",
        "docs/designs/b.md": "Parent: docs/designs/a.md\n## Children\n- `docs/designs/a.md`\n- `specs/011-b/spec.md`\n",
      }),
    );
    expect(errs.join()).toMatch(/cycle/);
  });

  it("flags a Children section on the root", () => {
    const errs = checkDesignTree(tree({ ...ok, "docs/charter.md": "# Charter\n## Children\n- `docs/product-spec.md`\n" }));
    expect(errs.join()).toMatch(/docs\/charter.md.*Children/);
  });

  it("exempts top designs from the two-children rule", () => {
    const errs = checkDesignTree(tree(ok));
    expect(errs.filter((e) => e.includes("at least two"))).toEqual([]);
    expect(ok["docs/product-spec.md"]).toMatch(/## Children\n$/);
  });

  it("the repository's own tree is valid (AC-24, AC-25)", () => {
    expect(checkDesignTree(loadDesignTree(repoRoot), { classes: configuredClasses() })).toEqual([]);
  });
});

function configuredClasses(): string[] {
  const yaml = readFileSync(join(repoRoot, "agents", "scheduler.yaml"), "utf8");
  return [...yaml.matchAll(/^\s+(?:feature|debt)_classes:\s*\[(.*)\]/gm)].flatMap((m) => m[1]!.split(",").map((c) => c.trim()));
}

const planned = (slug: string, extra = "") => `- planned: ${slug}\n  title: T ${slug}\n  brief: Brief ${slug}.\n${extra}`;
const withDesign = (children: string) => {
  const { "specs/011-b/spec.md": _unlisted, ...rest } = ok;
  return tree({ ...rest, "docs/designs/console.md": `Parent: docs/delivery-system-design.md\n## Children\n${children}` });
};

describe("checkDesignTree: planned children (spec 031 AC-2)", () => {
  const classes = ["class:product", "class:tooling"];
  const check = (children: string) => checkDesignTree(withDesign(children), { classes });

  it("counts planned children toward the two-children rule", () => {
    const children = "- `specs/010-a/spec.md`\n" + planned("later");
    expect(check(children)).toEqual([]);
    expect(check(planned("only")).join()).toMatch(/docs\/designs\/console.md.*at least two/);
  });

  it("rejects a planned child missing title or brief", () => {
    const errs = check("- `specs/010-a/spec.md`\n- planned: x\n  brief: b\n- planned: y\n  title: t\n");
    expect(errs.join("\n")).toMatch(/console.md: planned child x: missing title:/);
    expect(errs.join("\n")).toMatch(/console.md: planned child y: missing brief:/);
  });

  it("rejects a slug that does not match the pattern", () => {
    expect(check("- `specs/010-a/spec.md`\n" + planned("Bad_Slug")).join()).toMatch(/Bad_Slug.*slug/);
  });

  it("rejects duplicate slugs and a slug equal to a file sibling's", () => {
    expect(check("- `specs/010-a/spec.md`\n" + planned("x") + planned("x")).join()).toMatch(/planned child x: another child has the same slug/);
    expect(check("- `specs/010-a/spec.md`\n" + planned("a")).join()).toMatch(/planned child a: a spec with this slug exists/);
  });

  it("rejects an after: that names no sibling, itself, or a cycle", () => {
    const base = "- `specs/010-a/spec.md`\n";
    expect(check(base + planned("x", "  after: ghost\n")).join()).toMatch(/planned child x: after: ghost names no sibling/);
    expect(check(base + planned("x", "  after: x\n")).join()).toMatch(/planned child x: after: names the entry itself/);
    expect(check(base + planned("x", "  after: y\n") + planned("y", "  after: x\n")).join()).toMatch(/after: forms a cycle/);
    expect(check("- `specs/010-a/spec.md` (issue #5)\n" + planned("x", "  after: specs/010-a/spec.md, y\n") + planned("y")).filter((e) => /after/.test(e))).toEqual([]);
  });

  // Spec 212: trees whose spec files exist with the right Parent: line, so the whole error list is compared.
  const D = "docs/designs/console.md";
  const withSpecs = (children: string, specs: string[]) => {
    const t = withDesign(children);
    t.delete("specs/010-a/spec.md");
    for (const s of specs) t.set(s, `Parent: ${D}\n`);
    return checkDesignTree(t, { classes });
  };

  it("names the path when an after: slug is a spec file sibling's (spec 212 AC-1)", () => {
    expect(withSpecs("- `specs/106-a/spec.md` (issue #5)\n" + planned("b", "  after: a\n"), ["specs/106-a/spec.md"])).toEqual([
      `${D}: planned child b: after: a names the planned bullet that \`specs/106-a/spec.md\` replaced; write that path`,
    ]);
    expect(
      withSpecs("- `specs/106-a/spec.md` (issue #5)\n- `specs/107-a/spec.md` (issue #6)\n" + planned("b", "  after: a\n"), [
        "specs/106-a/spec.md",
        "specs/107-a/spec.md",
      ]),
    ).toEqual([
      `${D}: planned child b: after: a names the planned bullet that \`specs/106-a/spec.md\` or \`specs/107-a/spec.md\` replaced; write that path`,
    ]);
    expect(withSpecs("- `specs/106-a/spec.md` (issue #5)\n" + planned("b", "  after: ghost\n"), ["specs/106-a/spec.md"])).toEqual([
      `${D}: planned child b: after: ghost names no sibling`,
    ]);
    // `a` is both a planned slug and a spec file sibling's slug: the reference names the planned sibling.
    const both = withSpecs("- `specs/106-a/spec.md` (issue #5)\n" + planned("a") + planned("b", "  after: a\n"), ["specs/106-a/spec.md"]);
    expect(both).toEqual([`${D}: planned child a: a spec with this slug exists, so the planned bullet should be replaced by the file bullet`]);
  });

  it("refuses an after: on a spec bullet that records no issue (spec 212 AC-2)", () => {
    const err = (slug: string) =>
      `${D}: planned child ${slug}: after: specs/106-a/spec.md names a spec whose bullet records no issue, so the scheduler cannot tell when it is done; add \`(issue #<n>)\` to that bullet`;
    const specs = ["specs/106-a/spec.md"];
    expect(withSpecs("- `specs/106-a/spec.md`\n" + planned("b", "  after: specs/106-a/spec.md\n"), specs)).toEqual([err("b")]);
    expect(withSpecs("- `specs/106-a/spec.md` (issue #5)\n" + planned("b", "  after: specs/106-a/spec.md\n"), specs)).toEqual([]);
    expect(withSpecs("- `specs/106-a/spec.md` (row E, issue #38)\n" + planned("b", "  after: specs/106-a/spec.md\n"), specs)).toEqual([]);
    expect(withSpecs("- `specs/106-a/spec.md`\n" + planned("b"), specs)).toEqual([]);
    const t = withDesign("- `docs/designs/s.md`\n" + planned("b", "  after: docs/designs/s.md\n"));
    t.delete("specs/010-a/spec.md");
    t.set("docs/designs/s.md", `Parent: ${D}\n## Children\n- \`specs/106-a/spec.md\`\n- \`specs/107-c/spec.md\`\n`);
    t.set("specs/106-a/spec.md", "Parent: docs/designs/s.md\n");
    t.set("specs/107-c/spec.md", "Parent: docs/designs/s.md\n");
    const sub = (a: string, c: string) =>
      `Parent: ${D}\n## Children\n- \`specs/106-a/spec.md\`${a}\n- \`specs/107-c/spec.md\`${c}\n`;
    const reach = (spec: string, owner: string, waiter = "b", ref = "docs/designs/s.md") =>
      `${D}: planned child ${waiter}: after: ${ref} reaches ${spec} in ${owner} whose bullet records no issue, so the scheduler cannot tell when it is done; add \`(issue #<n>)\` to that bullet`;
    expect(checkDesignTree(t, { classes })).toEqual([
      reach("specs/106-a/spec.md", "docs/designs/s.md"),
      reach("specs/107-c/spec.md", "docs/designs/s.md"),
    ]);
    t.set("docs/designs/s.md", sub(" (issue #5)", " (row E, issue #38)"));
    expect(checkDesignTree(t, { classes })).toEqual([]);
    // Spec 359: nested designs, no local after:, design-bullet issues do not excuse spec bullets.
    const nested = (extra = "") => {
      const n = withDesign("- `docs/designs/s.md` (issue #9)\n" + planned("b", "  after: docs/designs/s.md\n") + extra);
      n.delete("specs/010-a/spec.md");
      n.set("docs/designs/s.md", `Parent: ${D}\n## Children\n- \`specs/106-a/spec.md\` (issue #1)\n- \`docs/designs/t.md\` (issue #2)\n- \`specs/108-e/spec.md\`\n`);
      n.set("docs/designs/t.md", `Parent: docs/designs/s.md\n## Children\n- \`docs/designs/u.md\` (issue #3)\n- \`specs/109-f/spec.md\`\n${planned("p")}`);
      n.set("docs/designs/u.md", `Parent: docs/designs/t.md\n## Children\n- \`specs/110-g/spec.md\`\n- \`specs/111-h/spec.md\` (issue #4)\n`);
      for (const [x, d] of [["106-a", "s"], ["108-e", "s"], ["109-f", "t"], ["110-g", "u"], ["111-h", "u"]]) n.set(`specs/${x}/spec.md`, `Parent: docs/designs/${d}.md\n`);
      return n;
    };
    expect(checkDesignTree(nested(), { classes })).toEqual([
      reach("specs/110-g/spec.md", "docs/designs/u.md"),
      reach("specs/109-f/spec.md", "docs/designs/t.md"),
      reach("specs/108-e/spec.md", "docs/designs/s.md"),
    ]);
    // two waiting siblings each get diagnostics
    expect(checkDesignTree(nested(planned("c", "  after: docs/designs/s.md\n")), { classes }).filter((e) => e.includes("planned child c:"))).toHaveLength(3);
    // removing the wait restores acceptance
    const free = nested();
    free.set(D, (free.get(D) ?? "").replace("  after: docs/designs/s.md\n", ""));
    expect(checkDesignTree(free, { classes })).toEqual([]);
    // a design-file cycle terminates; a missing design keeps only its structural error
    const cyc = nested();
    cyc.set("docs/designs/u.md", (cyc.get("docs/designs/u.md") ?? "") + "- `docs/designs/s.md`\n");
    const cycErrs = checkDesignTree(cyc, { classes });
    expect(cycErrs.filter((e) => e.includes("reaches"))).toHaveLength(3);
    const gone = nested();
    gone.delete("docs/designs/u.md");
    const goneErrs = checkDesignTree(gone, { classes });
    expect(goneErrs.filter((e) => e.includes("reaches"))).toHaveLength(2);
    expect(goneErrs.some((e) => /child docs\/designs\/u.md does not exist/.test(e))).toBe(true);
    expect(
      withSpecs("- `specs/106-a/spec.md`\n" + planned("b", "  after: specs/106-a/spec.md\n") + planned("c", "  after: specs/106-a/spec.md\n"), specs),
    ).toEqual([err("b"), err("c")]);
  });

  it("rejects an unknown class and an issue: that is not #<n>", () => {
    const base = "- `specs/010-a/spec.md`\n";
    expect(check(base + planned("x", "  class: class:nope\n")).join()).toMatch(/planned child x: class class:nope/);
    expect(check(base + planned("x", "  issue: 12\n")).join()).toMatch(/planned child x: issue: 12 is not #<n>/);
  });
});

describe("designTreeReport (spec 031 AC-10)", () => {
  const bot = "app[bot]";
  const issue = (n: number, o: Partial<IssueData>): IssueData => ({
    number: n, title: "", author: bot, body: "", labels: [], labelEvents: [], createdAt: "", state: "open", ...o,
  });

  it("resolves a planned child by the bot-authored marker, not by another author's", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "report-"));
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "delivery-system-design.md"), "Parent: docs/charter.md\n## Children\n" + planned("a") + planned("b"));
    const issues = [
      issue(5, { body: childMarker("docs/delivery-system-design.md", "a"), state: "closed" }),
      issue(6, { body: childMarker("docs/delivery-system-design.md", "b"), author: "stranger", state: "closed" }),
    ];
    const entries = designTreeReport(root, { issues, botLogin: bot }).get("docs/delivery-system-design.md")!;
    expect(entries[0]).toMatchObject({ slug: "a", recordedIssue: 5, done: true, effectiveClass: "class:tooling" });
    expect(entries[1]!.recordedIssue).toBeUndefined();
    expect(entries[1]!.done).toBe(false);
  });

  it("judges a planned child linked to a split sub-design by the sub-design's children (spec 209 AC-3)", () => {
    const report = (x: "open" | "done") =>
      designTreeReport(SPLIT_ROOT, { issues: splitIssues(x, "done"), botLogin: SPLIT_BOT }).get(SPLIT_D)!.find((e) => e.slug === "a")!;
    expect(report("open")).toMatchObject({ recordedIssue: 10, done: false, dead: false });
    expect(report("done")).toMatchObject({ recordedIssue: 10, done: true, dead: false });
  });

  describe("exists and dead (spec 073 AC-1)", () => {
    const design = "docs/delivery-system-design.md";
    const build = () => {
      const root = mkdtempSync(join(tmpdir(), "report-"));
      mkdirSync(join(root, "docs"), { recursive: true });
      mkdirSync(join(root, "specs/010-a"), { recursive: true });
      writeFileSync(join(root, "specs/010-a/spec.md"), "Parent: docs/delivery-system-design.md\n");
      writeFileSync(
        join(root, design),
        "Parent: docs/charter.md\n## Children\n- `specs/010-a/spec.md`\n- `specs/011-gone/spec.md`\n" +
          planned("a") + planned("b") + planned("c", "  issue: #7\n") + planned("d", "  issue: #8\n") + planned("e") + planned("f", "  issue: #9\n"),
      );
      return root;
    };
    const issues = [
      issue(5, { body: childMarker(design, "a") }),
      issue(8, { state: "closed", labels: ["abandoned"] }),
      issue(10, { body: childMarker(design, "e"), state: "closed", labels: ["abandoned"] }),
      issue(9, { state: "closed" }),
    ];

    it("reports exists for file children and dead for planned children", () => {
      const entries = designTreeReport(build(), { issues, botLogin: bot }).get(design)!;
      expect(entries.slice(0, 2).map((e) => e.exists)).toEqual([true, false]);
      const [a, b, c, d, e, f] = entries.slice(2);
      expect(a!.recordedIssue).toBe(5);
      expect([a!.done, a!.dead]).toEqual([false, false]);
      expect(b!.recordedIssue).toBeUndefined();
      expect([b!.done, b!.dead]).toEqual([false, false]);
      expect(c).toMatchObject({ recordedIssue: 7, dead: true });
      expect(d).toMatchObject({ recordedIssue: 8, dead: true, done: false });
      expect(e).toMatchObject({ recordedIssue: 10, dead: true, done: false });
      expect(f).toMatchObject({ recordedIssue: 9, done: true, dead: false });
    });

    it("without an issue list, planned children carry neither done nor dead", () => {
      const entries = designTreeReport(build(), { botLogin: bot }).get(design)!;
      expect(entries.slice(0, 2).map((e) => e.exists)).toEqual([true, false]);
      for (const e of entries.slice(2)) {
        expect(e.done).toBeUndefined();
        expect(e.dead).toBeUndefined();
      }
    });
  });
});

describe("checkUniqueNumbers", () => {
  const fixture = (dirs: string[], files: string[]) => {
    const root = mkdtempSync(join(tmpdir(), "uniq-"));
    mkdirSync(join(root, "specs"), { recursive: true });
    for (const d of dirs) mkdirSync(join(root, "specs", d), { recursive: true });
    mkdirSync(join(root, "docs/decisions"), { recursive: true });
    writeFileSync(join(root, "specs/README.md"), "x");
    writeFileSync(join(root, "docs/decisions/README.md"), "x");
    for (const f of files) writeFileSync(join(root, "docs/decisions", f), "x");
    return root;
  };
  it("flags two specs with one number", () => {
    expect(checkUniqueNumbers(fixture(["030-test-board", "030-beyond-github"], []))).toEqual(["specs: number 030 is held by 030-beyond-github and 030-test-board"]);
  });
  it("accepts distinct numbers", () => expect(checkUniqueNumbers(fixture(["030-a", "031-b"], ["0001-a.md", "0002-b.md"]))).toEqual([]));
  it("flags two ADRs with one number and ignores README.md", () => {
    expect(checkUniqueNumbers(fixture([], ["0006-a.md", "0006-b.md"]))).toEqual(["docs/decisions: number 0006 is held by 0006-a and 0006-b"]);
  });
  it("accepts a root with neither directory", () => expect(checkUniqueNumbers(mkdtempSync(join(tmpdir(), "uniq-")))).toEqual([]));
  it("holds on the repository", () => expect(checkUniqueNumbers(repoRoot)).toEqual([]));
});
