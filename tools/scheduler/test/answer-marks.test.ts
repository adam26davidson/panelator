import { describe, expect, it } from "vitest";
import { addedTextByFile, hasMark, markIds } from "../src/chain/answer-marks.ts";

const M = "(maintainer answer, question #555)";

describe("markIds and hasMark (spec 529 AC-1)", () => {
  it("reads a mark on one line", () => {
    expect(markIds(`See ${M}.`)).toEqual([555]);
    expect(hasMark(`See ${M}.`, 555)).toBe(true);
    expect(hasMark(`See ${M}.`, 55)).toBe(false);
  });
  it("accepts spaces and tabs between words", () => {
    expect(hasMark("(maintainer \t answer,\tquestion  #555)", 555)).toBe(true);
  });
  it.each([
    ["after (maintainer", "(maintainer\n  answer, question #555)"],
    ["after answer,", "(maintainer answer,\n  question #555)"],
    ["after question", "(maintainer answer, question\n  #555)"],
    ["with CRLF", "(maintainer answer,\r\n  question #555)"],
    ["with trailing blanks", "(maintainer \t\n\t answer, question #555)"],
  ])("finds a mark wrapped %s", (_n, text) => {
    expect(hasMark(text, 555)).toBe(true);
    expect(markIds(text)).toEqual([555]);
  });
  it("lists each id once, ascending", () => {
    const t = `(maintainer\nanswer, question #900) x (maintainer answer, question #7) y ${M} ${M}`;
    expect(markIds(t)).toEqual([7, 555, 900]);
  });
  it.each([
    ["blank line", "(maintainer\n\nanswer, question #555)"],
    ["block quote", "(maintainer\n> answer, question #555)"],
    ["list marker", "(maintainer answer,\n- question #555)"],
    ["break inside id", "(maintainer answer, question #55\n5)"],
    ["no comma", "(maintainer answer question #555)"],
    ["no paren", "(maintainer answer, question #555"],
  ])("finds no mark with %s", (_n, text) => {
    expect(markIds(text)).toEqual([]);
    expect(hasMark(text, 555)).toBe(false);
  });
});

const diff = (...parts: string[]) => parts.join("\n") + "\n";

describe("addedTextByFile (spec 529 AC-2)", () => {
  it("joins added lines of a hunk, hunks and files separately", () => {
    const d = diff(
      "diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md",
      "@@ -1,0 +2,2 @@", "+one (maintainer", "+answer, question #555) end",
      "@@ -9,0 +11,2 @@", "+x (maintainer answer,", "@@ -20 +22 @@", "-old", "+question #555)",
      "diff --git a/b.md b/b.md", "--- a/b.md", "+++ b/b.md",
      "@@ -1,0 +1 @@", "+(maintainer answer, question",
      "diff --git a/c.md b/c.md", "--- a/c.md", "+++ b/c.md",
      "@@ -1,0 +1 @@", "+#555)",
      "diff --git a/gone.md b/gone.md", "--- a/gone.md", "+++ /dev/null", "@@ -1 +0,0 @@", "-bye",
    );
    const m = addedTextByFile(d);
    expect(m.get("a.md")).toBe("one (maintainer\nanswer, question #555) end\n\nx (maintainer answer,\n\nquestion #555)");
    expect(hasMark(m.get("a.md")!, 555)).toBe(true);
    expect(hasMark(m.get("b.md")!, 555)).toBe(false);
    expect(hasMark(m.get("c.md")!, 555)).toBe(false);
    expect(m.has("gone.md")).toBe(false);
    expect(m.has("/dev/null")).toBe(false);
  });
  it("does not take an added line starting with ++ for a header", () => {
    const d = diff("diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -0,0 +1,2 @@", "+++ not a header", "+tail");
    expect(addedTextByFile(d).get("a.md")).toBe("++ not a header\ntail");
  });
});
