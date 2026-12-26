// Spec 472 AC-11 and AC-12: a notice for each condition, a clear for each absent one, and sending.
import { describe, expect, it } from "vitest";
import { CONDITION_AREA, HEALTH_CONDITIONS, HEALTH_REASONS, assessHealth, type Condition, type HealthEvent } from "../src/health.ts";
import { healthNotices, sendHealth, type HealthClear, type HealthNotice, type HealthNotifier } from "../src/health-notice.ts";
import { T0, drill, healthyInput, notStored, stored } from "./health-fixtures.ts";

const SENTENCE: Record<string, string> = {
  "evidence-missing": "recovery evidence could not be read", "never-run": "no capture run is recorded", "heartbeat-missing": "no capture run was recorded when one was expected",
  "backup-stale": "datasets are past their recovery point target", "backup-never": "datasets have never been stored", "backup-failing": "the newest capture run failed",
  "backup-partial": "the newest capture run was interrupted", "restore-failed": "the newest restore drill failed", "restore-partial": "the newest restore drill verified only in part",
  "restore-stale": "the newest verified restore drill is older than its interval", "restore-never": "no restore drill counts as a verification",
  "capacity-deferred": "captures are deferred for lack of space", "capacity-cost": "the storage estimate does not fit the cap",
};
const SAFE = /^[A-Za-z0-9 .,:;()-]+$/;
const cond = (code: (typeof HEALTH_CONDITIONS)[number], over: Partial<Condition> = {}): Condition => ({
  code, area: CONDITION_AREA[code], count: 3, total: 5, age_s: 7300, by_priority: { critical: 2, standard: 1 }, reasons: [{ code: "over-cap", count: 2 }], ...over,
});
const withConditions = (conditions: Condition[], over: Partial<HealthEvent> = {}): HealthEvent => ({ ...assessHealth(healthyInput(T0), T0), conditions, ...over });

describe("spec 472 AC-11: notices and clears", () => {
  it.each(HEALTH_CONDITIONS.map((c) => [c]))("gives %s its text", (code) => {
    const { notify, clear } = healthNotices(withConditions(HEALTH_CONDITIONS.map((c) => cond(c))));
    const n = notify.find((x) => x.label === `recovery-${code}`)!;
    expect(n).toEqual({ issue: 0, gate: "infra", label: `recovery-${code}`, text: n.text });
    expect(n.text.startsWith(`Recovery health: ${SENTENCE[code]}.`)).toBe(true);
    expect(n.text).toContain("Count 3 of 5.");
    expect(n.text).toContain("Age 2 hours.");
    expect(n.text).toContain("Priorities: critical 2, standard 1.");
    expect(n.text).toContain("Reasons: over-cap 2.");
    expect(n.text.endsWith("Checked on this host only.")).toBe(true);
    expect(n.text).toMatch(SAFE);
    expect(n.text.length).toBeLessThanOrEqual(400);
    expect(clear).toEqual([]);
  });
  it("omits what a condition does not have", () => {
    const { notify } = healthNotices(withConditions([cond("backup-never", { age_s: null, by_priority: {}, reasons: [], total: 0 })]));
    expect(notify[0]!.text).toBe("Recovery health: datasets have never been stored. Count 3. Checked on this host only.");
  });
  it("stays within 400 characters in the worst case", () => {
    const longest = [...HEALTH_REASONS].sort((a, b) => b.length - a.length).slice(0, 8);
    const prios = Object.fromEntries(["a", "b", "c", "d", "e"].map((k, i) => [k.repeat(32), 10 ** 15 + i]));
    const c = cond("backup-stale", { count: 10 ** 15, total: 10 ** 15, age_s: 10 ** 15, by_priority: prios, reasons: longest.map((code) => ({ code, count: 10 ** 15 })) });
    const t = healthNotices(withConditions([c])).notify[0]!.text;
    expect(t.length).toBeLessThanOrEqual(400);
    expect(t).toMatch(SAFE);
    expect(t.match(/Priorities: ([^.]*)\./)![1]!.split(", ")).toHaveLength(3);
    expect(t).toContain("other");
    expect(t.match(/Reasons: ([^.]*)\./)![1]!.split(", ")).toHaveLength(3);
  });
  it("clears the codes the event does not list, in the table's order", () => {
    const e = assessHealth(healthyInput(T0, { runs: [stored(T0 - 3000_000), notStored(T0 - 1000, "failed", ["wrong-key"])] }), T0);
    const { notify, clear } = healthNotices(e);
    expect(notify.map((n) => n.label)).toEqual(["recovery-backup-failing"]);
    expect(clear).toHaveLength(12);
    expect(clear).not.toContainEqual({ issue: 0, gate: "infra", label: "recovery-backup-failing" });
    expect(clear[0]).toEqual({ issue: 0, gate: "infra", label: "recovery-evidence-missing" });
  });
  it("clears nothing of an unknown area", () => {
    const e = assessHealth(healthyInput(T0, { runs: null }), T0);
    const labels = healthNotices(e).clear.map((c) => c.label);
    expect(labels).toEqual(["recovery-restore-failed", "recovery-restore-partial", "recovery-restore-stale", "recovery-restore-never"]);
    const d = assessHealth(healthyInput(T0, { drills: null }), T0);
    const dl = healthNotices(d).clear.map((c) => c.label);
    expect(dl).not.toContain("recovery-restore-failed");
    expect(dl).toContain("recovery-capacity-cost");
    expect(dl).toContain("recovery-backup-stale");
  });
  it("is empty under the never-enabled and the test activations", () => {
    for (const activation of ["never-enabled", "test", "other"]) {
      const e = assessHealth(healthyInput(T0, { activation, runs: [notStored(T0 - 1000, "failed")], drills: [drill("full", T0, { outcome: "failed" })] }), T0);
      expect(healthNotices(e)).toEqual({ notify: [], clear: [] });
    }
  });
});

describe("spec 472 AC-12: sending", () => {
  const three = withConditions([cond("backup-stale"), cond("restore-failed"), cond("capacity-cost")]);
  it("clears first, then notifies in order, and one throw stops nothing", async () => {
    const calls: string[] = [];
    let n = 0;
    const notifier: HealthNotifier = {
      clear: (s: HealthClear) => { calls.push(`clear ${s.label}`); },
      notify: (x: HealthNotice) => { calls.push(`notify ${x.label}`); if (++n === 2) throw new Error("secret detail"); return n === 1 ? { channel: "telegram" } : undefined; },
    };
    const r = await sendHealth(notifier, three);
    expect(r).toEqual({ sent: 2, suppressed: 0, queued: 0, failed: 1, cleared: 10 });
    expect(calls.slice(0, 10).every((c) => c.startsWith("clear "))).toBe(true);
    expect(calls.slice(10)).toEqual(["notify recovery-backup-stale", "notify recovery-restore-failed", "notify recovery-capacity-cost"]);
    expect(JSON.stringify(r)).not.toContain("secret");
  });
  it("counts suppressed and queued results", async () => {
    const channels = ["suppressed", "queued", "log"];
    const r = await sendHealth({ notify: async () => ({ channel: channels.shift() }) }, three);
    expect(r).toEqual({ sent: 1, suppressed: 1, queued: 1, failed: 0, cleared: 0 });
  });
  it("counts a throwing clear as failed and still notifies", async () => {
    const seen: string[] = [];
    const r = await sendHealth({ clear: async () => { throw new Error("x"); }, notify: async (x) => { seen.push(x.label); } }, three);
    expect(r).toMatchObject({ sent: 3, failed: 10, cleared: 0 });
    expect(seen).toHaveLength(3);
  });
  it("calls nothing for an event that is not enabled", async () => {
    let calls = 0;
    const nn: HealthNotifier = { notify: () => { calls++; }, clear: () => { calls++; } };
    expect(await sendHealth(nn, withConditions([cond("backup-stale")], { activation: "test" }))).toEqual({ sent: 0, suppressed: 0, queued: 0, failed: 0, cleared: 0 });
    expect(calls).toBe(0);
  });
});
