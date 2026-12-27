import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendFindings, onFindingsQueued } from "../src/state/findings.ts";
import { savePatch } from "../src/state/patches.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

const env = { issue: 7, stage: "implement" as const, run_id: "7-implement-1-x", timestamp: "2026-10-12T00:00:00Z" };
const good = { what: "w", where: "x.ts:1", evidence: "e", noticed_how: "n" };

describe("appendFindings (AC-28)", () => {
  it("queues valid records with the envelope and keeps invalid ones in rejected/ (review focus 4)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "f-")));
    await ensureStateDirs(p);
    const r = await appendFindings(p, env, [good, { what: "no where" }]);
    expect(r.queued).toBe(1);
    expect(r.rejected).toHaveLength(1);
    const lines = readFileSync(p.findingsQueue, "utf8").trim().split("\n");
    expect(JSON.parse(lines[0])).toEqual({ ...env, finding: good });
    const rejected = readdirSync(p.findingsRejected);
    expect(rejected).toEqual(["7-implement-1-x-1.json"]);
    expect(JSON.parse(readFileSync(join(p.findingsRejected, rejected[0]), "utf8"))).toMatchObject({ envelope: env, errors: expect.any(Array) });
  });
  it("spec 558 AC-11: a private finding is forced to security, issue 0 and lane private, and its finding.queued event is in the lane's store only", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "f-")));
    await ensureStateDirs(p);
    const lane = statePaths(p.privateLaneRecords);
    const secret = { ...good, evidence: "SECRET-CANARY exploit detail", security: false };
    const r = await appendFindings(p, { ...env, lane: "private" }, [secret]);
    expect(r.queued).toBe(1);
    const line = JSON.parse(readFileSync(p.findingsQueue, "utf8").trim());
    expect(line).toMatchObject({ issue: 0, lane: "private", finding: { security: true } });
    const eventsIn = (d: string) => { try { return readdirSync(d).map((f) => readFileSync(join(d, f), "utf8")).join(""); } catch { return ""; } };
    expect(eventsIn(p.events)).not.toContain("finding.queued");
    expect(eventsIn(p.events)).not.toContain("SECRET-CANARY");
    expect(eventsIn(lane.events)).toContain("finding.queued");
    await appendFindings(p, env, [good]);
    expect(eventsIn(p.events)).toContain("finding.queued");
  });
  it("keeps stops_pipeline on a queued record and rejects a wrong type (spec 063 AC-1)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "f-")));
    await ensureStateDirs(p);
    const r = await appendFindings(p, env, [{ ...good, stops_pipeline: true }, { ...good, stops_pipeline: "yes" }]);
    expect(r.queued).toBe(1);
    expect(r.rejected).toHaveLength(1);
    const lines = readFileSync(p.findingsQueue, "utf8").trim().split("\n");
    expect(JSON.parse(lines[0]).finding.stops_pipeline).toBe(true);
  });
  it("is a no-op for an empty list and does not create the queue file", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "f-")));
    await ensureStateDirs(p);
    expect(await appendFindings(p, env, [])).toEqual({ queued: 0, rejected: [] });
    expect(() => readFileSync(p.findingsQueue)).toThrow();
  });
});

describe("savePatch (AC-15)", () => {
  it("writes the diff with the issue and timestamp in the name, or null for an empty diff", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "p-")));
    await ensureStateDirs(p);
    const path = await savePatch(p, 7, "diff --git a/x b/x\n", new Date("2026-10-12T01:02:03Z"));
    expect(path?.endsWith("patches/7-20261012T010203.patch")).toBe(true);
    expect(await savePatch(p, 7, "", new Date())).toBeNull();
  });
});

describe("appendFindings exclusion (spec 020)", () => {
  it("passes the excluded agent name to the queued listener, undefined when not given", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "f-")));
    await ensureStateDirs(p);
    const calls: unknown[][] = [];
    onFindingsQueued(p, async (...a) => { calls.push(a); });
    await appendFindings(p, env, [good], { exclude: "x" });
    await appendFindings(p, env, [good]);
    expect(calls).toEqual([[1, 0, "x"], [1, expect.any(Number), undefined]]);
  });
});
