import { describe, expect, it } from "vitest";
import type { BlockCondition } from "../src/chain/types.ts";
import { blockEndsWhen } from "../src/service/loop.ts";

// Spec 229 AC-2: one text for every member of BlockCondition.
describe("blockEndsWhen (spec 229 AC-2)", () => {
  const cases: [BlockCondition, string][] = [
    [{ kind: "main_green", check: "test", main_sha: "a" }, "required check test is neither failed nor pending on main's head"],
    [{ kind: "paths", paths: ["Cargo.lock"], main_sha: "a", source: "fix" }, "main changes a file equal to or under one of the paths, or 24 hours of scheduler running time pass"],
    [{ kind: "paths", paths: ["Cargo.lock"], main_sha: "a" }, "main changes a file equal to or under one of the paths, or 24 hours of scheduler running time pass"],
    [{ kind: "paths", paths: ["x"], main_sha: "a", source: "gate" }, "main changes a file equal to or under one of the paths"],
    [{ kind: "board", main_sha: "a" }, "the test board's state is ok or unknown"],
    [{ kind: "issues", issues: [5, 9], main_sha: "a" }, "none of the issues it names is open, or one of them is closed as abandoned"],
  ];
  it.each(cases)("%j", (c, text) => expect(blockEndsWhen(c)).toBe(text));
});
