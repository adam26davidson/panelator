import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TriageEntry } from "../src/filer/input.ts";
import { rewriteLineage } from "../src/filer/lineage.ts";
import { readJsonLines } from "../src/state/jsonl.ts";

const row = (ref: string, issue: unknown, at = "2026-11-01T00:00:00Z", extra: Record<string, unknown> = {}): TriageEntry =>
  ({ ref, outcome: "rewrite", reason: "r", run_id: "x", at, issue, ...extra }) as TriageEntry;
const obj = (m: Map<number, { replacedAt: string; via: number[] }>) => Object.fromEntries(m);

describe("rewriteLineage (spec 145 AC-1, AC-2)", () => {
  it("reads a direct rewrite", () => {
    expect(obj(rewriteLineage([row("issue:103", 200, "T1")], 200))).toEqual({ 103: { replacedAt: "T1", via: [200] } });
  });
  it("reads a transitive rewrite, via from successor up to the issue", () => {
    const t = [row("issue:103", 200, "T1"), row("issue:200", 300, "T2")];
    expect(obj(rewriteLineage(t, 300))).toEqual({ 200: { replacedAt: "T2", via: [300] }, 103: { replacedAt: "T1", via: [200, 300] } });
  });
  it("is empty when no row names the issue, or there are no rows", () => {
    expect(rewriteLineage([row("issue:103", 200)], 300).size).toBe(0);
    expect(rewriteLineage([], 300).size).toBe(0);
  });
  it("a missing file reads as no rows", async () => {
    expect(await readJsonLines<TriageEntry>(join(mkdtempSync(join(tmpdir(), "lin-")), "none.jsonl"))).toEqual([]);
  });
  it.each(["retry", "close", "escalate", "file", "defer"])("ignores outcome %s", (outcome) => {
    expect(rewriteLineage([{ ...row("issue:103", 200), outcome }], 200).size).toBe(0);
  });
  it("ignores failed rows and malformed refs, issues and self-rewrites", () => {
    const bad = [
      row("issue:103", 200, "T", { failed: true }),
      row("103", 200), row("issue:0", 200), row("issue:-1", 200), row("issue:abc", 200), row("issue:1.5", 200),
      row("issue:104", undefined), row("issue:105", 1.5), row("issue:106", 0), row("issue:200", 200),
    ];
    expect(rewriteLineage(bad, 200).size).toBe(0);
  });
  it("puts an ambiguous predecessor in neither lineage", () => {
    const t = [row("issue:103", 200), row("issue:103", 201)];
    expect(rewriteLineage(t, 200).size).toBe(0);
    expect(rewriteLineage(t, 201).size).toBe(0);
  });
  it("gives an empty lineage on a cycle", () => {
    const t = [row("issue:1", 2), row("issue:2", 3), row("issue:3", 1)];
    expect(rewriteLineage(t, 1).size).toBe(0);
  });
});
