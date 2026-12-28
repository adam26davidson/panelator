import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listBlocked } from "../src/state/blocked.ts";
import { statePaths } from "../src/state/paths.ts";
import { collisions, fmtAdr, fmtSpec, holders, nextFree, numberedPaths, reserveSerially, type Holder } from "../src/chain/numbers.ts";
import { initialChainState } from "../src/chain/machine.ts";
import type { Claim } from "../src/state/claims.ts";

const h = (kind: "spec" | "adr", number: number, holder = "x"): Holder => ({ kind, number, holder });
const claim = (issue: number, reserved: { spec: number | null; adr: number | null }): Claim => ({
  issue, state: { ...initialChainState(issue), reserved }, worktree: "w", started_at: "t", last_activity_at: "t", run_id: null,
});

describe("numberedPaths", () => {
  it("reads spec directories by their spec.md or README.md and ADR files by number", () => {
    expect(numberedPaths(["specs/030-a/spec.md", "specs/031-b/README.md", "specs/031-b/notes.md", "docs/decisions/0006-x.md", "docs/decisions/README.md", "specs/README.md", "docs/decisions/12-short.md"])).toEqual([
      { kind: "spec", number: 30, path: "specs/030-a" },
      { kind: "spec", number: 31, path: "specs/031-b" },
      { kind: "adr", number: 6, path: "docs/decisions/0006-x.md" },
    ]);
  });
});

describe("nextFree", () => {
  it("takes one past the largest for a spec, not the smallest gap (spec 133 AC-2)", () => {
    expect(nextFree([h("spec", 1), h("spec", 5), h("adr", 9)], "spec")).toBe(6);
  });
  it("takes the smallest unheld number for an ADR, ignoring spec holders (spec 133 AC-1)", () => {
    const adrs = (...n: number[]) => n.map((x) => h("adr", x));
    expect(nextFree(adrs(1, 2, 3, 5, 9), "adr")).toBe(4);
    expect(nextFree(adrs(1, 2, 3, 4, 5), "adr")).toBe(6);
    expect(nextFree([], "adr")).toBe(1);
    expect(nextFree([...adrs(1, 2), h("spec", 3)], "adr")).toBe(3);
    expect(nextFree([h("spec", 1), h("adr", 9)], "adr")).toBe(1);
  });
  it("starts at 1 with no holders", () => {
    expect(nextFree([], "spec")).toBe(1);
    expect(nextFree([], "adr")).toBe(1);
  });
  it("pads", () => {
    expect([fmtSpec(65), fmtAdr(11)]).toEqual(["065", "0011"]);
  });
});

describe("collisions", () => {
  it("names the holder of each added number, and only for the same kind", () => {
    const held = [h("spec", 30, "specs/030-a"), h("adr", 6, "PR #4"), h("adr", 30, "issue #2's reservation")];
    expect(collisions(["specs/030-b/spec.md", "docs/decisions/0006-y.md", "specs/031-c/spec.md", "docs/decisions/0030-z.md"], held)).toEqual([
      { kind: "spec", number: 30, holder: "specs/030-a" },
      { kind: "adr", number: 6, holder: "PR #4" },
      { kind: "adr", number: 30, holder: "issue #2's reservation" },
    ]);
  });
});

describe("holders", () => {
  const asked: string[][] = [];
  const deps = (prs: { number: number; added: string[] }[], claims: Claim[], paused: Claim[] = [], blocked: Claim[] = []) => ({
    repoDir: "r", paths: {} as never, gh: { openPullRequestsAddedFiles: async (a: string[]) => { asked.push(a); return prs; } }, authors: ["app[bot]", "maint"], listClaims: async () => claims,
    listPaused: async () => paused as never, listBlocked: async () => blocked as never,
    mainFiles: async () => ["specs/064-a/spec.md", "docs/decisions/0010-a.md", "docs/charter.md"],
  });
  it("gathers main, open PRs and the other claims' reservations", async () => {
    const got = await holders(deps([{ number: 5, added: ["specs/065-h/spec.md", "a.txt"] }, { number: 6, added: [] }], [claim(1, { spec: 66, adr: null }), claim(2, { spec: 67, adr: 11 })]), 2);
    expect(got).toEqual([
      h("spec", 64, "specs/064-a"), h("adr", 10, "docs/decisions/0010-a.md"), h("spec", 65, "PR #5"), h("spec", 66, "issue #1's reservation"),
    ]);
  });
  it("skips the run's own pull requests", async () => {
    expect(await holders(deps([{ number: 5, added: ["specs/065-h/spec.md"] }], []), 2, [5])).toEqual([h("spec", 64, "specs/064-a"), h("adr", 10, "docs/decisions/0010-a.md")]);
  });
  it.each(["claim", "paused", "blocked"] as const)("selects both kinds from every holder source, excluding the current %s and its PRs (spec 297 AC-3)", async (current) => {
    const own = claim(9, { spec: 999, adr: 6 });
    const d = deps([
      { number: 5, added: ["specs/070-hand/spec.md", "docs/decisions/0002-hand.md", "notes.md"] },
      { number: 6, added: ["specs/998-own/spec.md", "docs/decisions/0006-own.md"] },
      { number: 7, added: ["specs/997-own/spec.md", "docs/decisions/0006-own-too.md"] },
    ], [claim(1, { spec: 72, adr: 3 }), claim(4, { spec: null, adr: null }), ...(current === "claim" ? [own] : [])],
    [claim(2, { spec: 75, adr: 4 }), ...(current === "paused" ? [own] : [])],
    [claim(3, { spec: 80, adr: 5 }), ...(current === "blocked" ? [own] : [])]);
    d.authors = ["configured-app[bot]", "configured-maintainer"];
    d.mainFiles = async () => ["specs/064-a/spec.md", "docs/decisions/0001-a.md", "docs/decisions/0010-a.md", "docs/charter.md"];
    asked.length = 0;
    const got = await holders(d, 9, [6, 7]);
    const expected = [
      h("spec", 64, "specs/064-a"), h("adr", 1, "docs/decisions/0001-a.md"), h("adr", 10, "docs/decisions/0010-a.md"),
      h("spec", 70, "PR #5"), h("adr", 2, "PR #5"),
      h("spec", 72, "issue #1's reservation"), h("adr", 3, "issue #1's reservation"),
      h("spec", 75, "issue #2's reservation"), h("adr", 4, "issue #2's reservation"),
      h("spec", 80, "issue #3's reservation"), h("adr", 5, "issue #3's reservation"),
    ];
    expect(asked).toEqual([["configured-app[bot]", "configured-maintainer"]]);
    expect(got).toEqual(expected);
    expect(nextFree(got, "spec")).toBe(81); // Spec gaps are not reused.
    expect(nextFree(got, "adr")).toBe(6); // The gap below main's ADR 0010 is reused.
    expect(collisions([
      "specs/064-copy/spec.md", "docs/decisions/0001-copy.md", "docs/decisions/0010-copy.md",
      "specs/070-copy/spec.md", "docs/decisions/0002-copy.md",
      "specs/072-copy/spec.md", "docs/decisions/0003-copy.md",
      "specs/075-copy/spec.md", "docs/decisions/0004-copy.md",
      "specs/080-copy/spec.md", "docs/decisions/0005-copy.md",
      "specs/081-free/spec.md", "docs/decisions/0006-free.md",
      "specs/997-own/spec.md", "specs/998-own/spec.md", "specs/999-own/spec.md",
    ], got)).toEqual(expected);
  });
  it("forwards the trusted logins to the listing and uses its counted PRs (spec 297 AC-3)", async () => {
    asked.length = 0;
    // The listing drops an outside PR (a spec 999 and an ADR 0006), so what it returns holds.
    const got = await holders(deps([], []), 2);
    expect(asked).toEqual([["app[bot]", "maint"]]);
    expect(nextFree(got, "spec")).toBe(65);
    expect(nextFree(got, "adr")).toBe(1);
    expect(collisions(["specs/065-mine/spec.md", "docs/decisions/0001-mine.md"], got)).toEqual([]);
    const kept = await holders(deps([{ number: 5, added: ["specs/065-hand/spec.md"] }], []), 2);
    expect(nextFree(kept, "spec")).toBe(66);
    expect(collisions(["specs/065-x/spec.md"], kept)[0].holder).toBe("PR #5");
  });
});

describe("holders of paused and blocked chains (spec 251 AC-1)", () => {
  const mk = (paused: Claim[], blocked: Claim[], over: Partial<Record<string, unknown>> = {}) => ({
    repoDir: "r", paths: {} as never, gh: { openPullRequestsAddedFiles: async () => [] }, authors: ["app[bot]", "maint"], listClaims: async () => [],
    listPaused: async () => paused as never, listBlocked: async () => blocked as never,
    mainFiles: async () => ["specs/064-a/spec.md"], ...over,
  });
  it("lists their reservations, skips except, and a paused number is not free", async () => {
    const d = mk([claim(1, { spec: 65, adr: null })], [claim(2, { spec: null, adr: 3 }), claim(3, { spec: 70, adr: null })]);
    const got = await holders(d, 3);
    expect(got).toEqual([h("spec", 64, "specs/064-a"), h("spec", 65, "issue #1's reservation"), h("adr", 3, "issue #2's reservation")]);
    expect(nextFree(got, "spec")).toBe(66);
    expect(collisions(["specs/065-x/spec.md"], got)[0].holder).toBe("issue #1's reservation");
  });
  it("throws when a record cannot be read", async () => {
    await expect(holders(mk([], [], { listPaused: async () => { throw new Error("eio"); } }), 9)).rejects.toThrow("eio");
    await expect(holders(mk([], [], { listBlocked: async () => { throw new Error("eio"); } }), 9)).rejects.toThrow("eio");
  });
});

describe("holders with the real listBlocked (spec 251 AC-1)", () => {
  const real = (paths: ReturnType<typeof statePaths>) => ({
    repoDir: "r", paths, gh: { openPullRequestsAddedFiles: async () => [] }, authors: ["app[bot]"], listClaims: async () => [],
    listPaused: async () => [], listBlocked, mainFiles: async () => ["specs/064-a/spec.md"],
  });
  it("reads a missing blocked directory as empty and throws when it cannot be listed", async () => {
    const root = await mkdtemp(join(tmpdir(), "panelator-test-numbers-"));
    try {
      const paths = statePaths(root);
      expect(await holders(real(paths), 9)).toEqual([h("spec", 64, "specs/064-a")]);
      await writeFile(paths.blocked, "not a directory");
      await expect(holders(real(paths), 9)).rejects.toMatchObject({ code: "ENOTDIR" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("reserveSerially", () => {
  it("runs one at a time and survives a failure", async () => {
    const order: string[] = [];
    const a = reserveSerially(async () => { order.push("a1"); await new Promise((r) => setTimeout(r, 10)); order.push("a2"); throw new Error("x"); });
    const b = reserveSerially(async () => { order.push("b"); return 1; });
    await expect(a).rejects.toThrow("x");
    expect(await b).toBe(1);
    expect(order).toEqual(["a1", "a2", "b"]);
  });
});
