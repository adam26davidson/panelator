import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseSpec } from "../src/spec/parse.ts";
import { citedPathsText, listedPathsText, sensitiveGlobsText } from "../src/stages/plan-input.ts";

const root = mkdtempSync(join(tmpdir(), "plan-input-"));
const wt = join(root, "wt");
mkdirSync(join(wt, "dir"), { recursive: true });
writeFileSync(join(wt, "a.txt"), "hello\n");
symlinkSync("a.txt", join(wt, "link.txt"));
mkdirSync(join(root, "outside"));
writeFileSync(join(root, "outside", "file.txt"), "x");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const specWith = (section: string) => `# 1. T\n\n## 1. Goal\n\n\`goal.txt\`\n\n## 4. Interfaces and files\n\n${section}\n\n## 5. Verification\n\n\`v.txt\`\n`;

describe("listedPathsText (spec 305 AC-1, AC-3)", () => {
  it("gives a line for each distinct entry the scope gate reads, in order, with its state", () => {
    const text = specWith([
      "- `a.txt`", "- `dir/`", "- `missing/file.ts`", "- `a.txt` again", "- the old `in/sentence.ts` stays", "- `host.json`",
      "- `tools/scheduler/test/e2e-*.test.ts`", "- `../outside/file.txt`", "- `link.txt`",
    ].join("\n"));
    const out = listedPathsText(text, wt)!;
    expect(out.split("\n")).toEqual([
      "- `a.txt` (file, 6 bytes)",
      "- `dir/` (directory)",
      "- `missing/file.ts` (not in the worktree)",
      "- `in/sentence.ts` (not in the worktree)",
      "- `host.json` (not in the worktree)",
      "- `tools/scheduler/test/e2e-*.test.ts` (not in the worktree)",
      "- `../outside/file.txt` (not in the worktree)",
      "- `link.txt` (not a file or directory)",
    ]);
    expect(out.split("\n").map((l) => /^- `([^`]+)`/.exec(l)![1])).toEqual([...new Set(parseSpec(text).listedPaths)]);
  });

  it("does not fail when a lookup does", () => {
    expect(listedPathsText(specWith("`a.txt/below`"), wt)).toBe("- `a.txt/below` (not in the worktree)");
  });

  it("gives nothing for a section with no backticked path, and for an empty spec", () => {
    expect(listedPathsText(specWith("No files."), wt)).toBeUndefined();
    expect(listedPathsText("", wt)).toBeUndefined();
  });
});

describe("sensitiveGlobsText (spec 305 AC-2)", () => {
  it("gives one line for each glob in order, and nothing for none", () => {
    expect(sensitiveGlobsText(["a/", "b/**"])).toBe("- `a/`\n- `b/**`");
    expect(sensitiveGlobsText([])).toBeUndefined();
  });
});

describe("citedPathsText (spec 307 AC-1, AC-3)", () => {
  const cwt = join(root, "cited");
  const put = (path: string, text = "x") => {
    mkdirSync(join(cwt, path, ".."), { recursive: true });
    writeFileSync(join(cwt, path), text);
  };
  put("tools/README.md", "12345");
  put("AGENTS.md", "12");
  put("firmware/main.c");
  for (const n of ["051-a", "070-b", "107-c", "115-d", "200-x", "200-y"]) put(`specs/${n}/spec.md`, "abc");
  mkdirSync(join(cwt, "specs/112-empty"), { recursive: true });
  symlinkSync(join(root, "outside"), join(cwt, "away"));
  symlinkSync("AGENTS.md", join(cwt, "alias.md"));
  for (let i = 0; i < 50; i++) put(`many/f${i}.ts`);

  it("gives a line for each cited path that exists, in the order of first citation", () => {
    const out = citedPathsText(
      "Look at tools/README.md:68 and spec 070 AC-3.",
      "In tools/README.md:73-95 (and :1), tools/README.md:68 again, then firmware/** and missing/x.ts, "
        + "../outside/file.txt, tools/../AGENTS.md, /etc/hosts, https://example.com/a/b.md, bricked/absent, "
        + "see AGENTS.md. Also Specs 051, 107, 112 and 115, spec 999, spec 200, spec 070 and specs/070-b/spec.md.",
      cwt,
    );
    expect(out!.split("\n")).toEqual([
      "- `tools/README.md` (file, 5 bytes, cited at 68, 73-95)",
      "- `specs/070-b/spec.md` (file, 3 bytes)",
      "- `firmware/` (directory)",
      "- `AGENTS.md` (file, 2 bytes)",
      "- `specs/051-a/spec.md` (file, 3 bytes)",
      "- `specs/107-c/spec.md` (file, 3 bytes)",
      "- `specs/115-d/spec.md` (file, 3 bytes)",
    ]);
  });

  it("interleaves spec numbers and paths, and reads no list across the title and the body", () => {
    expect(citedPathsText("spec", "051, then AGENTS.md, spec 107 and tools/README.md", cwt)!.split("\n").map((l) => /`([^`]+)`/.exec(l)![1]))
      .toEqual(["AGENTS.md", "specs/107-c/spec.md", "tools/README.md"]);
  });

  it("follows no symlink, and lists one path once however it is written", () => {
    expect(citedPathsText("away/file.txt alias.md AGENTS.md/below", "./AGENTS.md AGENTS.md firmware/ ./firmware/", cwt))
      .toBe("- `./AGENTS.md` (file, 2 bytes)\n- `firmware/` (directory)");
  });

  it("does not fail when a lookup does, and gives nothing when nothing is cited", () => {
    expect(citedPathsText("spec 070", `x/${"a".repeat(5000)}.ts AGENTS.md`, join(root, "no-such"))).toBeUndefined();
    expect(citedPathsText("A small fix", "Nothing to see, ./ and / and 1.5 here.", cwt)).toBeUndefined();
  });

  it("keeps the first 40", () => {
    const out = citedPathsText("t", Array.from({ length: 50 }, (_, i) => `many/f${i}.ts`).join(" "), cwt)!.split("\n");
    expect(out).toHaveLength(40);
    expect(out[39]).toBe("- `many/f39.ts` (file, 1 bytes)");
  });
});
