import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const run = (args: string[], input?: string): string => execFileSync("git", args, { cwd: root, encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
const tracked = (...extra: string[]): string[] => run(["ls-files", "-z", ...extra]).split("\0").filter(Boolean);

/** `path: diff: <answer>` records of `git check-attr -z`, as a map from path to the answer. */
function diffAttr(paths: string[]): Map<string, string> {
  const out = run(["check-attr", "-z", "--stdin", "diff"], paths.join("\0") + "\0").split("\0");
  const m = new Map<string, string>();
  for (let i = 0; i + 2 < out.length; i += 3) m.set(out[i], out[i + 2]);
  return m;
}

describe("text-diffed files hold valid UTF-8 (spec 415)", () => {
  it("AC-8: .gitattributes marks *.cbor binary and every tracked .cbor has diff unset", () => {
    expect(readFileSync(`${root}.gitattributes`, "utf8").split("\n")).toContain("*.cbor binary");
    const cbor = tracked("--", "*.cbor");
    expect(cbor.length).toBeGreaterThan(0);
    const attrs = diffAttr(cbor);
    expect(cbor.filter((f) => attrs.get(f) !== "unset")).toEqual([]);
  });

  it("AC-9: a tracked file git diffs as text is valid UTF-8", () => {
    const candidates = tracked().filter((f) => {
      const st = lstatSync(`${root}${f}`, { throwIfNoEntry: false });
      if (!st?.isFile()) return false;
      const b = readFileSync(`${root}${f}`);
      return !b.subarray(0, 8000).includes(0) && !isUtf8(b);
    });
    const attrs = diffAttr(candidates);
    const bad = candidates.filter((f) => attrs.get(f) !== "unset");
    expect(bad, `${bad.join(", ")}: not valid UTF-8 but diffed as text; add a \`binary\` rule for the file to the root .gitattributes`).toEqual([]);
  });
});
