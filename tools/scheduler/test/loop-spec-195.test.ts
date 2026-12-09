import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { issue, rmClaim, routes, setup, serviceRecords, settled } from "./helpers/loop-harness.ts";

const rec = (n: number, at: string) => JSON.stringify({ issue: n, pr: n, cls: "feature", at });

describe("the shortlist over a torn merges.jsonl (spec 195 AC-2)", () => {
  it("claims the issue and reports the skipped line once an hour", async () => {
    const h = await setup(routes([issue(3, ["validated"])]));
    writeFileSync(join(h.paths.root, "merges.jsonl"), `${rec(1, "2026-10-11T00:00:00Z")}\n\0\0\0\n${rec(2, "2026-10-11T01:00:00Z")}\n`);
    const t = await h.s.tick();
    expect(t.claimed).toEqual([3]);
    expect(t.errors).toEqual([]);
    await settled(h.s);
    const skipped = () => serviceRecords(h.paths).filter((r) => r.kind === "jsonl-skipped-lines");
    expect(serviceRecords(h.paths).filter((r) => r.kind === "error")).toEqual([]);
    expect(skipped()).toHaveLength(1);
    expect(skipped()[0].file).toBe(join(h.paths.root, "merges.jsonl"));
    await rmClaim(h, 3);
    h.setNow(new Date("2026-10-12T12:10:00Z"));
    expect((await h.s.tick()).claimed).toEqual([3]);
    expect(skipped()).toHaveLength(1);
    await rmClaim(h, 3);
    h.setNow(new Date("2026-10-12T13:01:00Z"));
    expect((await h.s.tick()).claimed).toEqual([3]);
    expect(skipped()).toHaveLength(2);
  }, 30_000);
});
