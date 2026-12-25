import { describe, expect, it } from "vitest";
import {
  EXPECTED_GROUPS,
  GRACE_MS,
  NAMED_FILES,
  PHASE_MAX_MS,
  measure,
  parseOutput,
  renderReport,
  type Deps,
  type ExecResult,
  type Runner,
  type RunnerSpec,
} from "../src/measure-suite-contention.ts";

const SHA = "a".repeat(40);

interface FakeRunner extends Runner {
  spec: RunnerSpec;
  signals: string[];
  finish(code: number | null, signal?: string | null): void;
}

/** A fake clock: sleep advances it, and a sleeping call returns when the time has passed. */
function harness(over: Partial<Deps> & { execFail?: (cmd: string, args: string[]) => ExecResult | undefined; ignoreTerm?: boolean; autoFinish?: (r: FakeRunner) => void; missing?: string[]; heads?: (dir: string) => string } = {}) {
  let t = 1000;
  const calls: string[] = [];
  const runners: FakeRunner[] = [];
  const logs = new Map<string, string>();
  const deps: Deps = {
    now: () => t,
    sleep: async (ms) => void (t += ms),
    loadavg: () => [1, 2, 3],
    cores: () => 8,
    async exec(cmd, args, cwd) {
      calls.push(`${cmd} ${args.join(" ")} @${cwd.split("/").pop()}`);
      const f = over.execFail?.(cmd, args);
      if (f) return f;
      if (cmd === "git" && args[0] === "rev-parse") return { code: 0, out: `${over.heads ? over.heads(cwd) : SHA}\n` };
      if (cmd === "node") return { code: 0, out: "v26.0.0\n" };
      if (args.includes("--version")) return { code: 0, out: "vitest/9.9.9\n" };
      return { code: 0, out: "" };
    },
    start(spec) {
      calls.push(`start ${spec.label} ${spec.args.join(" ")}`);
      let resolve!: (v: { code: number | null; signal: string | null }) => void;
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => (resolve = r));
      const r: FakeRunner = {
        spec,
        signals: [],
        exited,
        signal(sig) {
          r.signals.push(sig);
          if (sig === "SIGKILL" || !over.ignoreTerm) resolve({ code: null, signal: sig });
        },
        finish: (code, signal = null) => resolve({ code, signal }),
      };
      runners.push(r);
      logs.set(spec.log, "");
      over.autoFinish?.(r);
      return r;
    },
    exists: (p) => logs.has(p) || !(over.missing ?? []).some((m) => p.endsWith(m)),
    read: (p) => logs.get(p) ?? "",
    write: () => {},
    mkdir: () => {},
    groups: () => EXPECTED_GROUPS,
    otherLoad: () => ["vitest run (another)"],
    ...over,
  };
  return { deps, calls, runners, logs, now: () => t };
}

describe("measure (spec 460 AC-1, AC-2)", () => {
  it("runs preparation, then the targeted phase, then two simultaneous whole-suite runners without PANELATOR_TEST_PART", async () => {
    process.env.PANELATOR_TEST_PART = "rest";
    const h = harness({ autoFinish: (r) => r.finish(0) });
    const rec = await measure(h.deps, "/w/wt");
    delete process.env.PANELATOR_TEST_PART;
    expect(rec.outcome).toBe("completed");
    const order = h.calls.filter((c) => c.startsWith("start") || c.startsWith("pnpm install") || c.startsWith("git clone"));
    expect(order.map((c) => c.split(" ")[0] + " " + c.split(" ")[1])).toEqual([
      "git clone", "pnpm install", "git clone", "pnpm install", "start targeted", "start whole-1", "start whole-2",
    ]);
    expect(h.calls.find((c) => c.startsWith("start targeted"))).toContain("exec vitest run --project tests tools/scheduler/test/bin.test.ts");
    const whole = h.runners.filter((r) => r.spec.label.startsWith("whole"));
    expect(whole).toHaveLength(2);
    expect(whole[0].spec.cwd).not.toBe(whole[1].spec.cwd);
    for (const r of whole) {
      expect(r.spec.args).toEqual(["exec", "vitest", "run"]);
      expect("PANELATOR_TEST_PART" in r.spec.env && r.spec.env.PANELATOR_TEST_PART !== undefined).toBe(false);
    }
    expect(rec.phases.map((p) => p.name)).toEqual(["targeted", "whole-suite"]);
    expect(rec.phases[1].overlapMs).toBeGreaterThanOrEqual(0);
    expect(rec.vitest).toBe("vitest/9.9.9");
  });

  it("records a runner's nonzero exit and its timeout messages", async () => {
    const h = harness({
      autoFinish: (r) => {
        if (r.spec.label === "whole-1") {
          h.logs.set(r.spec.log, "FAIL x.test.ts > a\nError: Test timed out in 30000ms.\n ✓ y.test.ts (3 tests) 120ms\n");
          r.finish(1);
        } else r.finish(0);
      },
    });
    const rec = await measure(h.deps, "/w/wt");
    const w = rec.phases[1].runners[0];
    expect(w.code).toBe(1);
    expect(w.findings.timeouts[0]).toContain("30000ms");
    expect(w.findings.fileTimings).toEqual(["✓ y.test.ts (3 tests) 120ms"]);
    expect(rec.phases[1].runners[1].findings.fileTimings).toBe("unknown");
    expect(rec.phases[1].load.length).toBeGreaterThan(0);
    expect(rec.phases[1].otherLoad).toEqual(["vitest run (another)"]);
  });

  it("records a cutoff at 180 s as an incomplete run and stops the groups with TERM", async () => {
    const h = harness({ autoFinish: (r) => void (r.spec.label === "targeted" && r.finish(0)) });
    const rec = await measure(h.deps, "/w/wt");
    const p = rec.phases[1];
    expect(p.cutoff).toBe(true);
    expect(p.endMs - p.startMs).toBeGreaterThanOrEqual(PHASE_MAX_MS);
    expect(p.runners.every((r) => r.exit === "cutoff")).toBe(true);
    expect(h.runners.filter((r) => r.spec.label.startsWith("whole")).every((r) => r.signals[0] === "SIGTERM")).toBe(true);
    expect(renderReport(rec)).toContain("CUT OFF");
  });

  it("escalates to KILL after the grace when TERM is ignored, before the next phase", async () => {
    const h = harness({ ignoreTerm: true, autoFinish: (r) => void (r.spec.label === "targeted" && setTimeout(() => r.finish(0), 0)) });
    const rec = await measure(h.deps, "/w/wt");
    const whole = h.runners.filter((r) => r.spec.label.startsWith("whole"));
    expect(whole.every((r) => r.signals.join() === "SIGTERM,SIGKILL")).toBe(true);
    expect(rec.phases[1].cutoff).toBe(true);
    expect(GRACE_MS).toBeGreaterThan(0);
  });

  it("reaps running groups when a later step throws", async () => {
    const h = harness({ autoFinish: (r) => void (r.spec.label === "targeted" && r.finish(0)) });
    h.deps.read = () => {
      throw new Error("boom");
    };
    const rec = await measure(h.deps, "/w/wt");
    expect(rec.outcome).toBe("inconclusive");
    expect(rec.reason).toContain("boom");
    expect(h.runners.filter((r) => r.spec.label.startsWith("whole")).every((r) => r.signals.includes("SIGTERM"))).toBe(true);
  });

  it("a failed preparation is inconclusive with its reason and starts no runner", async () => {
    const h = harness({ execFail: (cmd, args) => (cmd === "pnpm" && args[0] === "install" ? { code: 1, out: "ERR_LOCKFILE" } : undefined) });
    const rec = await measure(h.deps, "/w/wt");
    expect(rec.outcome).toBe("inconclusive");
    expect(rec.reason).toContain("preparation failed");
    expect(rec.reason).toContain("ERR_LOCKFILE");
    expect(h.runners).toHaveLength(0);
  });

  it("rejects scratch heads that differ from the commit", async () => {
    const h = harness({ heads: (dir) => (dir.endsWith("c2") ? "b".repeat(40) : SHA) });
    const rec = await measure(h.deps, "/w/wt");
    expect(rec.outcome).toBe("inconclusive");
    expect(rec.reason).toContain("heads differ");
    expect(h.runners).toHaveLength(0);
  });

  it("rejects a checkout without spec 278's three groups", async () => {
    const h = harness({ groups: () => [{ name: "tests", order: 0 }] });
    const rec = await measure(h.deps, "/w/wt");
    expect(rec.outcome).toBe("inconclusive");
    expect(rec.reason).toContain("three whole-suite groups");
  });

  it("records missing or renamed named files and runs only the present ones", async () => {
    const h = harness({ missing: ["loop-3.test.ts"], autoFinish: (r) => r.finish(0) });
    const rec = await measure(h.deps, "/w/wt");
    expect(rec.files.find((f) => f.path.endsWith("loop-3.test.ts"))?.present).toBe(false);
    expect(rec.files).toHaveLength(NAMED_FILES.length);
    expect(h.calls.find((c) => c.startsWith("start targeted"))).not.toContain("loop-3");
    expect(renderReport(rec)).toContain("missing or renamed");
  });

  it("the report keeps the targeted phase apart from the whole-suite windows", async () => {
    const h = harness({ autoFinish: (r) => r.finish(0) });
    const text = renderReport(await measure(h.deps, "/w/wt"));
    expect(text).toContain("## Targeted phase");
    expect(text).toContain("## Whole-suite observation window");
    expect(text).toContain("recorded apart from the phases");
  });
});

describe("parseOutput", () => {
  it("is explicitly unknown when nothing was emitted", () => {
    expect(parseOutput("")).toEqual({ timeouts: [], assertions: [], fileTimings: "unknown" });
  });
  it("picks up assertion messages", () => {
    expect(parseOutput("AssertionError: expected null to be 78").assertions).toHaveLength(1);
  });
});
