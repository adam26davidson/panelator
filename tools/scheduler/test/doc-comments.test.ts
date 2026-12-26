import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** 1-based line numbers of the second block of each stacked pair of doc blocks (spec 495 AC-9). */
function stackedDocPairs(text: string): number[] {
  const lines = text.split("\n");
  const pairs: number[] = [];
  let open = false;
  let prevCloseLine = -2; // 0-based index of the line where the last block closed with only whitespace after `*/`
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let from = 0;
    if (!open) {
      const t = line.trimStart();
      if (!t.startsWith("/**")) continue;
      if (prevCloseLine === i - 1) pairs.push(i + 1);
      from = line.length - t.length + 3;
    }
    const end = line.indexOf("*/", from);
    if (end < 0) { open = true; continue; }
    open = false;
    prevCloseLine = line.slice(end + 2).trim() === "" ? i : -2;
  }
  return pairs;
}

describe("stackedDocPairs", () => {
  it("finds two one-line blocks", () => {
    expect(stackedDocPairs("/** a */\n/** b */\nconst x = 1;")).toEqual([2]);
  });
  it("finds a multi-line block then a one-line block", () => {
    expect(stackedDocPairs("/**\n * a\n * b\n */\n/** c */\nconst x = 1;")).toEqual([5]);
  });
  it("finds a one-line block then a multi-line block", () => {
    expect(stackedDocPairs("/** a */\n/**\n * b\n */\nconst x = 1;")).toEqual([2]);
  });
  it("finds three one-line blocks", () => {
    expect(stackedDocPairs("/** a */\n/** b */\n/** c */\nconst x = 1;")).toEqual([2, 3]);
  });
  it("finds indented blocks", () => {
    expect(stackedDocPairs("class A {\n  /** a */\n  /** b */\n  m() {}\n}")).toEqual([3]);
  });
  it("ignores blocks with an empty line between", () => {
    expect(stackedDocPairs("/** a */\n\n/** b */\nconst x = 1;")).toEqual([]);
  });
  it("ignores a block after a declaration", () => {
    expect(stackedDocPairs("/** a */\nconst x = 1;\n/** b */\nconst y = 2;")).toEqual([]);
  });
  it("ignores code after the closing */", () => {
    expect(stackedDocPairs("/** a */ const x = 1;\n/** b */\nconst y = 2;")).toEqual([]);
  });
  it("ignores a glob inside a string", () => {
    expect(stackedDocPairs('const g = "backend/**/auth/**";\n/** b */\nconst y = 2;')).toEqual([]);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);
}

describe("scheduler source", () => {
  it("has no stacked doc comments", () => {
    const repo = join(import.meta.dirname, "..", "..", "..");
    const files = walk(join(repo, "tools", "scheduler", "src"));
    const rel = (f: string) => relative(repo, f).split("\\").join("/");
    expect(files.map(rel)).toContain("tools/scheduler/src/service/loop.ts");
    const found: string[] = [];
    for (const f of files) for (const n of stackedDocPairs(readFileSync(f, "utf8"))) found.push(`${rel(f)}:${n}`);
    const msg = found.length === 0 ? "" :
      `${found.join("\n")}\nA doc comment documents the declaration directly below it: move the upper comment to its own declaration or join it with the lower one.`;
    expect(msg).toBe("");
  });
});
