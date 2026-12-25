// Spec 472 AC-13 to AC-15: deduplication, recovery and re-arming are the scheduler's limiter's, through its real chain,
// in a temporary directory with an injected clock. No channel, no token, no network module.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notifierChain } from "../../scheduler/src/notify/chain.ts";
import { LASTING_GATES, rateLimited } from "../../scheduler/src/notify/rate-limit.ts";
import type { ClearSelector, Notification, Notifier } from "../../scheduler/src/notify/types.ts";
import { ensureStateDirs, statePaths } from "../../scheduler/src/state/paths.ts";
import { assessHealth, readHealth, type HealthEvent, type HealthInput } from "../src/health.ts";
import { healthNotices, sendHealth } from "../src/health-notice.ts";
import { CAPS, DAY, HOUR, T0, codesOf, drill, goodDrills, healthyInput, stored } from "./health-fixtures.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const H = HOUR * 1000;
const at = (h: number): number => T0 + h * H;

/** Three captures: alpha (hourly) and gamma (hourly) go stale, beta (daily) stays current; the newest line is a recent stored run. */
const CAPS3 = [{ ...CAPS[0]! }, { dataset: "gamma-hourly", priority: "critical", interval_s: HOUR, rpo_s: 2 * HOUR }, { ...CAPS[1]! }];
function stale(now: number, over: Partial<HealthInput> = {}): HealthInput {
  const runs = [stored(T0 - 5 * H, ["alpha-hourly"]), stored(T0 - H, ["gamma-hourly", "beta-daily"]), stored(now - 1800_000, ["beta-daily"])];
  return healthyInput(now, { captures: CAPS3, runs, ...over });
}
const recovered = (now: number): HealthInput => healthyInput(now, { captures: CAPS3, runs: [stored(T0 - 5 * H, ["alpha-hourly"]), stored(now - 1800_000, ["alpha-hourly", "gamma-hourly", "beta-daily"])] });

function harness(innerOver: Partial<Notifier> = {}) {
  const dir = tempDir();
  const file = join(dir, "notify-sent.json");
  const delivered: Notification[] = [];
  const cleared: ClearSelector[] = [];
  let clock = T0;
  const mode = { reply: "telegram" as "telegram" | "queued", throws: false };
  const inner: Notifier = {
    async notify(n) { if (mode.throws) throw new Error("down"); delivered.push(n); return { channel: mode.reply }; },
    async clear(s) { cleared.push(s); },
    ...innerOver,
  };
  const limiter = rateLimited(inner, { hours: 1, repeatHours: 24, path: file }, () => new Date(clock));
  return {
    file, delivered, cleared, mode,
    set: (ms: number) => { clock = ms; },
    send: (e: HealthEvent) => sendHealth(limiter, e),
    held: (): string[] => (existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, "utf8"))) : []),
    labels: () => delivered.map((n) => n.label),
  };
}

describe("spec 472 AC-13: deduplication, recovery and re-arming", () => {
  it("delivers a lasting condition at hours 0 and 24 and suppresses it 28 times, while its text changes", async () => {
    const h = harness();
    let suppressed = 0;
    const texts: string[] = [];
    for (let i = 0; i < 30; i++) {
      h.set(at(i));
      const e = assessHealth(stale(at(i)), at(i));
      expect(codesOf(e)).toEqual(["backup-stale"]);
      texts.push(e.conditions[0]!.age_s + "/" + e.conditions[0]!.count);
      suppressed += (await h.send(e)).suppressed;
    }
    expect(h.labels()).toEqual(["recovery-backup-stale", "recovery-backup-stale"]);
    expect(suppressed).toBe(28);
    expect(new Set(texts).size).toBe(30);
    expect(h.delivered[0]!.text).not.toBe(h.delivered[1]!.text);
    expect(h.delivered.map((n) => [n.issue, n.gate])).toEqual([[0, "infra"], [0, "infra"]]);
  });
  it("re-arms on recovery: delivered again at once, so two deliveries in three hours", async () => {
    const h = harness();
    h.set(at(0)); await h.send(assessHealth(stale(at(0)), at(0)));
    h.set(at(1));
    const e1 = assessHealth(recovered(at(1)), at(1));
    expect(codesOf(e1)).toEqual([]);
    const r1 = await h.send(e1);
    expect(r1).toMatchObject({ sent: 0, suppressed: 0, cleared: 13 });
    expect(h.cleared.map((c) => c.label)).toContain("recovery-backup-stale");
    expect(h.labels()).toHaveLength(1);
    h.set(at(2)); await h.send(assessHealth(stale(at(2)), at(2)));
    expect(h.labels()).toEqual(["recovery-backup-stale", "recovery-backup-stale"]);
  });
  it("control: without the stored run it delivers once", async () => {
    const h = harness();
    for (let i = 0; i < 3; i++) { h.set(at(i)); await h.send(assessHealth(stale(at(i)), at(i))); }
    expect(h.labels()).toEqual(["recovery-backup-stale"]);
  });
  it("unknown re-arms nothing", async () => {
    const h = harness();
    h.set(at(0)); await h.send(assessHealth(stale(at(0)), at(0)));
    h.set(at(1)); await h.send(assessHealth(stale(at(1), { runs: null }), at(1)));
    expect(h.labels()).toEqual(["recovery-backup-stale", "recovery-evidence-missing"]);
    expect(h.cleared.map((c) => c.label)).not.toContain("recovery-backup-stale");
    h.set(at(2));
    const r = await h.send(assessHealth(stale(at(2)), at(2)));
    expect(r.suppressed).toBe(1);
    expect(h.labels()).toEqual(["recovery-backup-stale", "recovery-evidence-missing"]);
  });
  it("gives each condition its own identity", async () => {
    const h = harness();
    h.set(at(0));
    const e = assessHealth(stale(at(0), { drills: [drill("sample", at(0) - 1000), drill("full", at(0) - 1000, { outcome: "failed", gaps: [{ code: "locked", count: 1 }] })] }), at(0));
    expect(codesOf(e)).toEqual(["backup-stale", "restore-failed"]);
    expect(await h.send(e)).toMatchObject({ sent: 2, suppressed: 0 });
    expect(h.labels()).toEqual(["recovery-backup-stale", "recovery-restore-failed"]);
  });
  it("uses a gate that the scheduler repeats at the lasting window", () => { expect(LASTING_GATES).toContain("infra"); });
});

describe("spec 472 AC-14: a host that was off, and a network that is down", () => {
  const running = (now: number, extra: ReturnType<typeof stored>[] = []): HealthInput => healthyInput(now, { runs: [stored(T0), ...extra], drills: goodDrills(now) });
  it("reports the gap on the first evaluation after the jump, once, and clears after a stored run", async () => {
    const h = harness();
    const before = assessHealth(running(at(0.5)), at(0.5));
    expect(codesOf(before)).toEqual([]);
    h.set(at(0.5)); await h.send(before);
    const jump = T0 + 3 * DAY * 1000;
    const e = assessHealth(running(jump), jump);
    expect(codesOf(e)).toEqual(["heartbeat-missing", "backup-stale"]);
    expect(e.conditions[0]).toMatchObject({ age_s: 3 * DAY });
    expect(e.conditions[1]).toMatchObject({ count: 2, total: 2, by_priority: { critical: 1, standard: 1 } });
    h.set(jump); await h.send(e);
    h.set(jump + H); await h.send(assessHealth(running(jump + H), jump + H));
    expect(h.labels()).toEqual(["recovery-heartbeat-missing", "recovery-backup-stale"]);
    const later = jump + 2 * H;
    h.set(later);
    const ok = assessHealth(running(later, [stored(later - 60_000)]), later);
    expect(codesOf(ok)).toEqual([]);
    expect(ok.heartbeat.state).toBe("current");
    await h.send(ok);
    expect(h.cleared.map((c) => c.label)).toEqual(expect.arrayContaining(["recovery-heartbeat-missing", "recovery-backup-stale"]));
    expect(h.held()).toEqual([]);
    // the event from before the jump says nothing of health
    expect(readHealth(before, jump)).toEqual({ fresh: false, state: "unknown", heartbeat: "unknown", backup: "unknown", restore: "unknown", capacity: "unknown" });
  });
  it("counts a queued notice as queued and queues no second copy", async () => {
    const h = harness();
    h.mode.reply = "queued";
    h.set(at(0));
    expect(await h.send(assessHealth(stale(at(0)), at(0)))).toMatchObject({ queued: 1, sent: 0, failed: 0 });
    h.set(at(1));
    expect(await h.send(assessHealth(stale(at(1)), at(1)))).toMatchObject({ suppressed: 1, queued: 0 });
    expect(h.delivered).toHaveLength(1);
    expect(h.held()).toEqual(["0:infra:recovery-backup-stale"]);
  });
  it("counts a throwing notifier as failed, holds nothing and delivers on the next evaluation", async () => {
    const h = harness();
    h.mode.throws = true;
    h.set(at(0));
    expect(await h.send(assessHealth(stale(at(0)), at(0)))).toMatchObject({ failed: 1, sent: 0 });
    expect(h.held()).toEqual([]);
    h.mode.throws = false;
    h.set(at(1));
    expect(await h.send(assessHealth(stale(at(1)), at(1)))).toMatchObject({ sent: 1, failed: 0 });
    expect(h.labels()).toEqual(["recovery-backup-stale"]);
  });
});

describe("spec 472 AC-15: through the whole chain, in a temporary directory", () => {
  async function chain() {
    const dir = tempDir();
    const paths = statePaths(dir);
    await ensureStateDirs(paths);
    const logs: Record<string, unknown>[] = [];
    const notifier = notifierChain({ paths, telegram: () => null, now: () => new Date(T0), log: (r) => logs.push(r), hours: 1, repeatHours: 24 });
    const snapshot = (): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const f of readdirSync(dir, { recursive: true }) as string[]) { const p = join(dir, f); if (statSync(p).isFile()) out[f] = readFileSync(p, "utf8"); }
      return out;
    };
    const contacts = (): Array<Record<string, any>> => readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>)).filter((e) => e.kind === "maintainer.contact");
    return { notifier, snapshot, contacts };
  }
  it("sends two notices once, and suppresses them the second time", async () => {
    const w = await chain();
    const e = assessHealth(stale(T0, { drills: [drill("sample", T0 - 1000), drill("full", T0 - 1000, { outcome: "failed", gaps: [{ code: "locked", count: 1 }] })] }), T0);
    expect(e.conditions).toHaveLength(2);
    const r = await sendHealth(w.notifier, e);
    expect(r.failed).toBe(0);
    expect(r.suppressed).toBe(0);
    expect(r.sent + r.queued).toBe(2);
    const want = healthNotices(e).notify;
    expect(w.contacts()).toHaveLength(2);
    expect(w.contacts().map((c) => c.payload.text)).toEqual(want.map((n) => n.text));
    for (const c of w.contacts()) {
      expect(Object.keys(c.payload).sort()).toEqual(["channel", "kind", "label", "text"]);
      expect(c.payload.kind).toBe("notification");
      expect(JSON.stringify(c)).not.toMatch(/alpha-hourly|gamma-hourly|beta-daily/);
    }
    expect(await sendHealth(w.notifier, e)).toMatchObject({ suppressed: 2, failed: 0, sent: 0, queued: 0 });
    expect(w.contacts()).toHaveLength(2);
  });
  it("calls the chain not at all for the never-enabled and the test activations", async () => {
    const w = await chain();
    const before = w.snapshot();
    for (const activation of ["never-enabled", "test"]) {
      const e = assessHealth(stale(T0, { activation }), T0);
      expect(await sendHealth(w.notifier, e)).toEqual({ sent: 0, suppressed: 0, queued: 0, failed: 0, cleared: 0 });
    }
    expect(w.snapshot()).toEqual(before);
  });
});
