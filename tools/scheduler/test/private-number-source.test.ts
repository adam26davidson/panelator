import { describe, expect, it } from "vitest";
import { privateNumberSource } from "../src/lanes/chain-deps.ts";
import { statePaths } from "../src/state/paths.ts";

// Spec 558 AC-10: the private lane's sources a public chain's reservation reads, as the scheduler wires them.
describe("privateNumberSource (spec 558 AC-10)", () => {
  const paths = statePaths("/state");
  const gh = { openPullRequestsAddedFiles: async () => [] };
  it("reads the lane's clone and records", async () => {
    const calls: string[][] = [];
    const src = privateNumberSource(paths, gh, async (cwd, args) => { calls.push([cwd, ...args]); return args[0] === "ls-tree" ? "specs/700-x/spec.md\n" : "abc\n"; });
    expect(src.repoDir).toBe(paths.privateLaneClone);
    expect(src.paths.claims.startsWith(paths.privateLaneRecords)).toBe(true);
    expect(await src.mainFiles!()).toEqual(["specs/700-x/spec.md"]);
    expect(calls.every((c) => c[0] === paths.privateLaneClone)).toBe(true);
  });
  it("holds no file when the clone has no origin/main yet", async () => {
    const src = privateNumberSource(paths, gh, async (_cwd, args) => { if (args[0] === "rev-parse") throw new Error("no ref"); return "specs/1-a/spec.md\n"; });
    expect(await src.mainFiles!()).toEqual([]);
  });
  it("propagates a failed listing of an existing origin/main", async () => {
    const src = privateNumberSource(paths, gh, async (_cwd, args) => { if (args[0] === "ls-tree") throw new Error("broken"); return "abc\n"; });
    await expect(src.mainFiles!()).rejects.toThrow("broken");
  });
});
