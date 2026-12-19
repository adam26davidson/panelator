import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseSpec } from "../src/spec/parse.ts";
import { listedPathsText, sensitiveGlobsText } from "../src/stages/plan-input.ts";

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
