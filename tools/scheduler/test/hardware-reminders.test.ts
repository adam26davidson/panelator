import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  acceptPlan, hardwareReminders, MAX_PLAN_BYTES, REMINDER_INTERVAL_MS, REMINDER_TIMEOUT_MS, UNAVAILABLE_TEXTS,
  type ChildOutcome, type ChildRequest,
} from "../src/hardware/reminders.ts";
import { issue, routes, settled, setup } from "./helpers/loop-harness.ts";
import { rateLimited } from "../src/notify/rate-limit.ts";
import type { ClearSelector, Notification, Notifier } from "../src/notify/types.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const H = 3_600_000;
const D = 24 * H;
const BLOCK = { register_dir: "/srv/fictional-register", zone: "Europe/Berlin", hour: 9 };
const zero = { open: 0, reminded: 0, manual: 0, scheduled: 0, undated: 0 };
function plan(day: string, marks: Record<string, number> = {}, over: Record<string, unknown> = {}) {
  const n = Object.keys(marks).length;
  return {
    schema: "panelator-hardware-reminder-plan", version: 1, day, status: "ok", reason: null,
    marks: Object.entries(marks).map(([key, count]) => ({ key, count })),
    counts: { ...zero, open: n, reminded: n }, actions_text: n ? `Actions for ${day}` : null, on_text: `Reminders are on, first plan ${day}`, ...over,
  };
}
const unavailable = (day: string, reason: string) => plan(day, {}, { status: "unavailable", reason, actions_text: null, on_text: null });

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-hwrem-"));
  dirs.push(dir);
  let t = Date.parse("2026-12-24T09:00:00Z");
  const clock = () => new Date(t);
  const sent: Notification[] = [];
  const cleared: ClearSelector[] = [];
  const faults = { reject: 0 };
  const sink: Notifier = {
    async notify(n) {
      if (faults.reject > 0) {
        faults.reject--;
        throw new Error("sink down");
      }
      sent.push(n);
      return { channel: "telegram" };
    },
    async clear(s) {
      cleared.push(s);
    },
  };
  const requests: ChildRequest[] = [];
  const logs: Record<string, unknown>[] = [];
  let child: ChildOutcome = { outcome: "spawn-failed" };
  const statePath = join(dir, "state", "hardware", "reminders.json");
  const step = () =>
    hardwareReminders({
      start: async (req) => {
        requests.push(req);
        return child;
      },
      node: "/usr/bin/node", env: { PATH: "/bin", HOME: "/home/fictional" }, repoDir: "/srv/repo", block: BLOCK, statePath,
      notifier: rateLimited(sink, { hours: 4, repeatHours: 24, path: join(dir, "sent.json") }, clock),
      now: clock, log: (r) => void logs.push(r),
    });
  return {
    dir, statePath, sent, cleared, requests, logs, step,
    feed: (p: unknown) => void (child = { outcome: "ok", stdout: `${JSON.stringify(p)}\n` }),
    raw: (c: ChildOutcome) => void (child = c),
    at: (iso: string) => void (t = Date.parse(iso)),
    advance: (ms: number) => void (t += ms),
    faults,
    labels: () => sent.map((n) => n.label),
    count: (label: string) => sent.filter((n) => n.label === label).length,
    clears: (label: string) => cleared.filter((c) => c.label === label).length,
    state: () => JSON.parse(readFileSync(statePath, "utf8")),
  };
}

describe("AC-10 acceptPlan", () => {
  const ok = JSON.stringify(plan("2026-12-24", { "hold/maintainer/none": 1 }));
  it("accepts one line of the right shape, with or without its line feed", () => {
    expect(acceptPlan(`${ok}\n`)?.day).toBe("2026-12-24");
    expect(acceptPlan(ok)?.marks).toEqual([{ key: "hold/maintainer/none", count: 1 }]);
    expect(acceptPlan(JSON.stringify(unavailable("2026-12-24", "source-missing")))?.reason).toBe("source-missing");
  });
  it("refuses each deviation", () => {
    const p = (o: Record<string, unknown>) => JSON.stringify({ ...plan("2026-12-24", { "hold/maintainer/none": 1 }), ...o });
    const refused = [
      "", "not json", "[]", "null", `${ok}\n${ok}`, `${ok}\n\n`, ok.replace("}", ',"extra":1}'),
      p({ schema: "other" }), p({ version: 2 }), p({ day: "2026-02-30" }), p({ day: "today" }), p({ status: "maybe" }), p({ reason: "source-missing" }),
      p({ status: "unavailable", reason: null }), p({ status: "unavailable", reason: "reader-failed" }),
      p({ marks: [{ key: "Bad", count: 1 }] }), p({ marks: [{ key: "a", count: 0 }] }), p({ marks: [{ key: "a", count: 100 }] }),
      p({ marks: [{ key: "a", count: 1 }, { key: "a", count: 1 }] }), p({ marks: [{ key: "a/b/c/d", count: 1 }] }), p({ marks: [{ key: "a", count: 1, x: 1 }] }),
      p({ marks: Array.from({ length: 41 }, (_, i) => ({ key: `k-${"x".repeat(i)}`.replace(/[0-9]/g, ""), count: 1 })) }),
      p({ counts: { ...zero, open: 100 } }), p({ counts: { ...zero, open: -1 } }), p({ counts: { open: 0 } }), p({ counts: { ...zero, extra: 0 } }),
      p({ actions_text: "x".repeat(4097) }), p({ actions_text: "bad <b>html</b>" }), p({ actions_text: 5 }), p({ on_text: "tab\there" }),
      " ".repeat(MAX_PLAN_BYTES + 1),
    ];
    for (const r of refused) expect(acceptPlan(r), r.slice(0, 80)).toBeNull();
    expect(acceptPlan(p({ actions_text: "x".repeat(4096) }))).not.toBeNull();
  });
  it("accepts the longest text the hardware-check rules make, written out here", () => {
    const line = "- engineering-report-review, waiting on the manufacturer (yours to check), overdue by 99 days or more, for an attempt the register does not name";
    expect(line.length).toBe(144);
    const text = [
      "Hardware actions outstanding. This is a reminder only: it approves nothing, orders nothing and contacts no one.",
      ...Array.from({ length: 16 }, () => line),
      "- the current attempt is on hold and no open action is recorded for it",
      "More actions are open than this message lists.",
      "16 more left to your own timers (reminder: manual).",
      "The register's last observation of the current attempt is 99 days old.",
      "To end a reminder, set the action's state to resolved in the private register. To postpone it, write a later due_on.",
    ].join("\n");
    expect(text.length).toBeLessThan(3000);
    const out = `${JSON.stringify(plan("2026-12-24", { "engineering-report-review/manufacturer/unknown": 16 }, { actions_text: text }))}\n`;
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(MAX_PLAN_BYTES);
    expect(acceptPlan(out)?.actions_text).toBe(text);
  });
});

describe("AC-10 the child and its failures", () => {
  it("starts the script of the scheduler's own checkout with the flags, a fenced environment and bounds", async () => {
    const r = rig();
    r.feed(plan("2026-12-24"));
    await r.step();
    expect(r.requests).toEqual([{
      command: "/usr/bin/node", args: ["/srv/repo/tools/hardware-check/src/action-reminders.ts", "--register", "/srv/fictional-register", "--zone", "Europe/Berlin", "--hour", "9"],
      cwd: "/srv/repo", env: { PATH: "/bin", HOME: "/home/fictional" }, timeoutMs: REMINDER_TIMEOUT_MS, maxBytes: MAX_PLAN_BYTES,
    }]);
    expect(REMINDER_TIMEOUT_MS).toBe(10_000);
    expect(REMINDER_INTERVAL_MS).toBe(600_000);
  });
  it("logs each failure with its reason and nothing the child printed", async () => {
    const r = rig();
    for (const o of ["spawn-failed", "timeout", "exit-nonzero", "output-refused"] as const) {
      r.raw({ outcome: o });
      await r.step();
    }
    r.raw({ outcome: "ok", stdout: "SECRET-CHILD-OUTPUT" });
    await r.step();
    expect(r.logs.map((l) => l.reason)).toEqual(["spawn-failed", "timeout", "exit-nonzero", "output-refused", "output-refused"]);
    for (const l of r.logs) {
      expect(l.kind).toBe("hardware-reminders-failed");
      expect(JSON.stringify(l)).not.toContain("SECRET");
    }
    expect(r.sent).toEqual([]);
  });
  it("never throws when the starter throws or the log or notifier fail", async () => {
    const r = rig();
    const bad = hardwareReminders({
      start: async () => { throw new Error("x"); }, node: "n", env: {}, repoDir: "/r", block: BLOCK, statePath: r.statePath,
      notifier: { notify: async () => { throw new Error("n"); } }, now: () => new Date(), log: () => { throw new Error("log"); },
    });
    await expect(bad).resolves.toBeUndefined();
  });
});

const A = "follow-up/maintainer/none";
const B = "hold/maintainer/none";

describe("AC-11 one reminder a day", () => {
  it("sends one reminder in two hundred runs through a reminder day", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    for (let i = 0; i < 200; i++) {
      await r.step();
      r.advance(60_000);
    }
    expect(r.labels()).toEqual(["reminders-on", "actions"]);
    expect(r.sent[1]).toMatchObject({ issue: 0, gate: "hardware", label: "actions", text: "Actions for 2026-12-24" });
    expect(r.state()).toMatchObject({ on: true, day: "2026-12-24", actions_sent_day: "2026-12-24", marks: { [A]: 1 } });
  });
  it("sends none after a restart on the same day", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    r.advance(H);
    await r.step();
    expect(r.count("actions")).toBe(1);
  });
  it("sends none within the window when a run stopped before the sent day was written", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    writeFileSync(r.statePath, JSON.stringify({ ...r.state(), actions_sent_day: null }));
    r.advance(10 * 60_000);
    await r.step();
    expect(r.count("actions")).toBe(1);
    expect(r.state().actions_sent_day).toBe("2026-12-24");
  });
  it("sends again, once, after a sink that rejected", async () => {
    const r = rig();
    r.feed(plan("2026-12-24"));
    await r.step();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    r.faults.reject = 1;
    await r.step();
    expect(r.count("actions")).toBe(0);
    expect(r.state().actions_sent_day).toBeNull();
    r.advance(10 * 60_000);
    await r.step();
    r.advance(10 * 60_000);
    await r.step();
    expect(r.count("actions")).toBe(1);
  });
  it("sends one on the next reminder day, and one for several days missed", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    r.advance(D);
    r.feed(plan("2026-12-25", { [A]: 1 }));
    await r.step();
    expect(r.count("actions")).toBe(2);
    r.advance(3 * D);
    r.feed(plan("2026-12-28", { [A]: 1 }));
    await r.step();
    r.advance(H);
    await r.step();
    expect(r.count("actions")).toBe(3);
  });
  it("sends nothing for a plan without marks on any day", async () => {
    const r = rig();
    for (let i = 0; i < 5; i++) {
      r.feed(plan(`2026-12-${24 + i}`));
      await r.step();
      r.advance(D);
    }
    expect(r.labels()).toEqual(["reminders-on"]);
  });
});

describe("AC-12 new work re-arms", () => {
  async function two(first: Record<string, number>, second: Record<string, number>, between?: (r: ReturnType<typeof rig>) => Promise<void>) {
    const r = rig();
    r.feed(plan("2026-12-24", first));
    await r.step();
    const before = { sent: r.count("actions"), cleared: r.clears("actions") };
    await between?.(r);
    r.advance(10 * 60_000);
    r.feed(plan("2026-12-24", second));
    await r.step();
    return { sent: r.count("actions") - before.sent, cleared: r.clears("actions") - before.cleared, r };
  }
  const newWork: [string, Record<string, number>, Record<string, number>][] = [
    ["an action reaching its due day", { [B]: 1 }, { [B]: 1, [A]: 1 }],
    ["a second action in a group", { [A]: 1 }, { [A]: 2 }],
    ["an action set back to open", { [A]: 1 }, { [A]: 1, "receipt-check/shipper/none": 1 }],
    ["a manual mark removed from a due action", { [A]: 1 }, { [A]: 1, "follow-up/maintainer/earlier": 1 }],
    ["a due action naming the replacing attempt", { "follow-up/maintainer/earlier": 1 }, { "follow-up/maintainer/current": 1 }],
    ["a hold losing its last open action", { [A]: 1 }, { [A]: 1, "unowned-hold": 1 }],
  ];
  for (const [name, a, b] of newWork) {
    it(`treats ${name} as new work`, async () => {
      const x = await two(a, b);
      expect(x.cleared).toBe(1);
      expect(x.sent).toBe(1);
      expect(x.r.state().marks).toEqual(b);
    });
  }
  const notNew: [string, Record<string, number>, Record<string, number>, ((r: ReturnType<typeof rig>) => Promise<void>)?][] = [
    ["the same plan", { [A]: 1 }, { [A]: 1 }],
    ["the order of the marks", { [A]: 1, [B]: 1 }, { [B]: 1, [A]: 1 }],
    ["a group's count falling", { [A]: 2 }, { [A]: 1 }],
    ["one action resolved while another group stays", { [A]: 1, [B]: 1 }, { [B]: 1 }],
    ["a failed read followed by the same plan", { [A]: 1 }, { [A]: 1 }, async (r) => { r.raw({ outcome: "timeout" }); await r.step(); }],
  ];
  for (const [name, a, b, between] of notNew) {
    it(`does not treat ${name} as new work`, async () => {
      const x = await two(a, b, between);
      expect(x.cleared).toBe(0);
      expect(x.sent).toBe(0);
    });
  }
  it("does not treat a restart or a move from today to overdue as new work", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }, { actions_text: "Actions: due today" }));
    await r.step();
    r.feed(plan("2026-12-24", { [A]: 1 }, { actions_text: "Actions: overdue by 1 day" }));
    r.advance(H);
    await r.step();
    expect(r.count("actions")).toBe(1);
    expect(r.clears("actions")).toBe(1);
  });
  it("calls clear once when the marks become empty", async () => {
    const x = await two({ [A]: 1 }, {});
    expect(x.cleared).toBe(1);
    expect(x.sent).toBe(0);
    x.r.advance(60_000);
    await x.r.step();
    expect(x.r.clears("actions")).toBe(2);
  });
});

describe("AC-13 unavailable, stale and late", () => {
  it("sends the notice after an hour of failures and not before", async () => {
    const r = rig();
    r.feed(plan("2026-12-24"));
    await r.step();
    r.raw({ outcome: "exit-nonzero" });
    await r.step();
    r.advance(59 * 60_000);
    await r.step();
    expect(r.count("reminders-unavailable")).toBe(0);
    r.advance(60_000);
    await r.step();
    expect(r.count("reminders-unavailable")).toBe(1);
    expect(r.sent.at(-1)).toMatchObject({ issue: 0, gate: "hardware", label: "reminders-unavailable", text: UNAVAILABLE_TEXTS["reader-failed"] });
    expect(r.clears("reminders-on")).toBe(1);
  });
  it("repeats the notice 24 hours after the last one", async () => {
    const r = rig();
    r.feed(plan("2026-12-24"));
    await r.step();
    r.raw({ outcome: "timeout" });
    await r.step();
    r.advance(H);
    await r.step();
    expect(r.count("reminders-unavailable")).toBe(1);
    r.advance(D - 60_000);
    await r.step();
    expect(r.count("reminders-unavailable")).toBe(1);
    r.advance(60_000);
    await r.step();
    expect(r.count("reminders-unavailable")).toBe(2);
  });
  it("keeps marks across a failure and sends no new reminder that day, then announces the return", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    r.raw({ outcome: "timeout" });
    await r.step();
    expect(r.state().marks).toEqual({ [A]: 1 });
    r.advance(H);
    await r.step();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    r.advance(10 * 60_000);
    await r.step();
    expect(r.count("actions")).toBe(1);
    expect(r.count("reminders-on")).toBe(2);
    expect(r.clears("reminders-unavailable")).toBe(1);
    expect(r.state().failing_since).toBeNull();
  });
  it("treats a plan dated before the state's as a failed read with the clock text", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    r.feed(plan("2026-12-23", { [B]: 3 }));
    r.advance(60_000);
    await r.step();
    expect(r.state()).toMatchObject({ day: "2026-12-24", marks: { [A]: 1 } });
    r.advance(H);
    await r.step();
    expect(r.sent.at(-1)).toMatchObject({ label: "reminders-unavailable", text: UNAVAILABLE_TEXTS.clock });
    expect(r.count("actions")).toBe(1);
  });
  it("reports an unavailable plan with its reason", async () => {
    const r = rig();
    r.feed(plan("2026-12-24"));
    await r.step();
    r.feed(unavailable("2026-12-24", "source-malformed"));
    await r.step();
    r.advance(H);
    await r.step();
    expect(r.sent.at(-1)?.text).toBe(UNAVAILABLE_TEXTS["source-malformed"]);
  });
  it("is silent for a week, and writes no state, on a host that never had a register", async () => {
    const r = rig();
    r.feed(unavailable("2026-12-24", "source-missing"));
    for (let i = 0; i < 7 * 24; i++) {
      await r.step();
      r.advance(H);
    }
    expect(r.sent).toEqual([]);
    expect(existsSync(r.statePath)).toBe(false);
    r.feed(unavailable("2026-12-24", "source-malformed"));
    await r.step();
    expect(existsSync(r.statePath)).toBe(true);
  });
  it("does not treat a stale order as a failed read: the plan is reminded as written", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }, { actions_text: "Actions with The register's last observation of the current attempt is 40 days old." }));
    await r.step();
    expect(r.count("actions")).toBe(1);
    expect(r.count("reminders-unavailable")).toBe(0);
  });
});

describe("AC-14 the start and the maintainer's own timers", () => {
  it("sends the start notice once, before any reminder, and writes on", async () => {
    const r = rig();
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    expect(r.labels()).toEqual(["reminders-on", "actions"]);
    expect(r.sent[0]).toMatchObject({ issue: 0, gate: "hardware", label: "reminders-on", text: "Reminders are on, first plan 2026-12-24" });
    expect(r.state().on).toBe(true);
    expect(r.clears("reminders-on")).toBe(0);
    await r.step();
    expect(r.count("reminders-on")).toBe(1);
  });
  it("walks one action from manual through the notice to its first automatic reminder", async () => {
    const r = rig();
    // day 1: the action is written with reminder: manual; no reminder, the notice counts it
    r.feed(plan("2026-12-24", {}, { counts: { ...zero, open: 1, manual: 1 }, on_text: "Left to your own timers: 1." }));
    await r.step();
    expect(r.labels()).toEqual(["reminders-on"]);
    expect(r.sent[0]!.text).toContain("Left to your own timers: 1");
    // the same day: the mark is removed from the due action: new work, one reminder at once
    r.advance(H);
    r.feed(plan("2026-12-24", { [A]: 1 }));
    await r.step();
    r.advance(H);
    await r.step();
    expect(r.labels()).toEqual(["reminders-on", "actions"]);
  });
});

describe("AC-16 the step reaches the outside only through its dependencies", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/hardware/reminders.ts"), "utf8");
  it("imports no child process, network, environment or hardware-check module", () => {
    const specs = [...src.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);
    expect(specs.sort()).toEqual(["../notify/types.ts", "node:fs/promises", "node:path"]);
    expect(src.replace(/^\s*\/\/.*$/gm, "")).not.toMatch(/process\.env|child_process|node:net|node:http|fetch\(/);
  });
});

describe("AC-10 and AC-15 the step in the tick", () => {
  const okOutput = `${JSON.stringify(plan("2026-10-12", { "follow-up/maintainer/none": 1 }))}\n`;
  const tickOnce = async (t: Awaited<ReturnType<typeof setup>>) => {
    const info = await t.s.tick();
    await settled(t.s);
    return info;
  };
  const hardware = (t: Awaited<ReturnType<typeof setup>>) => t.notifications.filter((n) => n.gate === "hardware");

  it("builds no step, starts no child and writes no state without a starter, though the configuration holds the block", async () => {
    const t = await setup(routes([issue(1)]));
    expect(t.deps.cfg.hardware_reminders).toBeDefined();
    expect(t.deps.hardwareReminders).toBeUndefined();
    for (let i = 0; i < 7; i++) {
      await tickOnce(t);
      t.setNow(new Date(t.deps.now().getTime() + 10 * 60_000));
    }
    expect(hardware(t)).toEqual([]);
    expect(existsSync(t.paths.hardwareReminders)).toBe(false);
  });
  it("starts the child once on the first tick and again only after ten minutes", async () => {
    const t = await setup(routes([issue(1)]));
    const requests: ChildRequest[] = [];
    t.deps.hardwareReminders = {
      start: async (req) => {
        requests.push(req);
        return { outcome: "ok", stdout: okOutput };
      },
      node: "/usr/bin/node", env: { PATH: "/bin", HOME: "/home/fictional" },
    };
    await tickOnce(t);
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    const block = t.deps.cfg.hardware_reminders!;
    expect(requests[0]).toMatchObject({
      command: "/usr/bin/node", cwd: t.deps.repoDir, env: { PATH: "/bin", HOME: "/home/fictional" },
      args: [join(t.deps.repoDir, "tools/hardware-check/src/action-reminders.ts"), "--register", block.register_dir, "--zone", block.zone, "--hour", String(block.hour)],
    });
    expect(hardware(t).map((n) => n.label)).toEqual(["reminders-on", "actions"]);
    t.setNow(new Date(t.deps.now().getTime() + 9 * 60_000));
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    t.setNow(new Date(t.deps.now().getTime() + 60_000));
    await tickOnce(t);
    expect(requests).toHaveLength(2);
    expect(hardware(t)).toHaveLength(2);
  });
  it("leaves the tick's result as it was when the starter throws or rejects", async () => {
    const base = await setup(routes([issue(1)]));
    const baseline = await tickOnce(base);
    for (const start of [() => { throw new Error("sync"); }, async () => { throw new Error("async"); }]) {
      const t = await setup(routes([issue(1)]));
      t.deps.hardwareReminders = { start, node: "/usr/bin/node", env: {} };
      const info = await tickOnce(t);
      expect(info.errors).toEqual(baseline.errors);
      expect(hardware(t)).toEqual([]);
    }
  });
});
