import { describe, expect, it, vi } from "vitest";
import { RIG_HEADING, RIG_TIMEOUT_MS, RIG_UNAVAILABLE, RIG_WORDS, acceptRigText, rigEvidence, rigRelevant, type RigEvidenceDeps, type RigProcess } from "../src/stages/rig-evidence.ts";

const run = (o: Partial<Parameters<typeof rigRelevant>[0]> = {}) => ({ profile: "backend", texts: [], changedFiles: [], firmwarePaths: ["firmware/**"], ...o });
const GOOD = `${RIG_HEADING}), generated_at 2026-12-24T12:00:00.000Z: x.\n- Conflicts: none.\n`;

describe("rigRelevant (AC-8)", () => {
  it("holds for the firmware profile", () => {
    expect(rigRelevant(run({ profile: "firmware" }))).toBe(true);
    expect(rigRelevant(run())).toBe(false);
  });
  it("holds for each word as a whole word in any case", () => {
    for (const w of RIG_WORDS) {
      expect(rigRelevant(run({ texts: [`about the ${w}.`] })), w).toBe(true);
      expect(rigRelevant(run({ texts: [w.toUpperCase()] })), w).toBe(true);
    }
    expect(rigRelevant(run({ texts: ["Panel", "x on-board y"] }))).toBe(true);
    expect(rigRelevant(run({ texts: [undefined, "panelator dashboard rigid ribbon flashy 2usb usb2"] }))).toBe(false);
  });
  it("holds for a review's hardware or firmware path", () => {
    expect(rigRelevant(run({ changedFiles: ["hardware/status.yaml"] }))).toBe(true);
    expect(rigRelevant(run({ changedFiles: ["firmware/main/a.c"] }))).toBe(true);
    expect(rigRelevant(run({ changedFiles: ["web/a.ts"] }))).toBe(false);
  });
});

describe("acceptRigText (AC-9)", () => {
  it("accepts good output without its final line feed", () => {
    expect(acceptRigText(GOOD)).toBe(GOOD.slice(0, -1));
  });
  it("refuses long, many-lined, wrong-start and odd-character output", () => {
    expect(acceptRigText(GOOD + "a".repeat(4100))).toBeNull();
    expect(acceptRigText(GOOD + "a\n".repeat(11))).toBeNull();
    expect(acceptRigText("x" + GOOD)).toBeNull();
    expect(acceptRigText(GOOD + "<script>")).toBeNull();
    expect(acceptRigText(GOOD + "caf\u00e9")).toBeNull();
  });
});

type Script = { chunks?: string[]; code?: number | null; hang?: boolean; error?: boolean };
function deps(script: Script, over: Partial<RigEvidenceDeps> = {}) {
  const log = vi.fn();
  const calls: { cmd: string; args: string[]; opts: any }[] = [];
  const kill = vi.fn();
  const timers: { fn: () => void; ms: number }[] = [];
  const d: RigEvidenceDeps = {
    start: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      const h: Record<string, (x: any) => void> = {};
      const p: RigProcess = {
        stdout: { on: (_e, cb) => { h.data = cb; } },
        on: (e: string, cb: any) => { h[e] = cb; },
        kill,
      } as RigProcess;
      queueMicrotask(() => {
        if (script.hang) return;
        if (script.error) return h.error?.(new Error("/secret"));
        for (const c of script.chunks ?? []) h.data?.(Buffer.from(c));
        h.close?.(script.code ?? 0);
      });
      return p;
    },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
    node: "/usr/bin/node", repoDir: "/repo", historyPath: "/state/rig-observations.json", declared: true, issue: 7, log,
    env: { PATH: "/bin", HOME: "/h", PANELATOR_HIL_PORT: "/dev/x", GITHUB_ACTIONS: "false", RUNNER_ENVIRONMENT: "self-hosted", SECRET: "s", GH_TOKEN: "t" },
    ...over,
  };
  return { d, log, calls, kill, timers };
}

describe("rigEvidence (AC-9)", () => {
  it("starts the checkout's command with its history and the five variables", async () => {
    const { d, calls, log } = deps({ chunks: [GOOD] });
    expect(await rigEvidence(d)).toBe(GOOD.slice(0, -1));
    expect(calls[0]).toMatchObject({ cmd: "/usr/bin/node", args: ["tools/hil/src/rig-context.ts", "--history", "/state/rig-observations.json", "--rig-host"] });
    expect(calls[0]!.opts.cwd).toBe("/repo");
    expect(Object.keys(calls[0]!.opts.env).sort()).toEqual(["GITHUB_ACTIONS", "HOME", "PANELATOR_HIL_PORT", "PATH", "RUNNER_ENVIRONMENT"]);
    expect(log).not.toHaveBeenCalled();
    const u = deps({ chunks: [GOOD] }, { declared: false });
    await rigEvidence(u.d);
    expect(u.calls[0]!.args).not.toContain("--rig-host");
  });
  it("gives the fixed sentence and one reason for each failure, logging nothing the child printed", async () => {
    const cases: [Script, string][] = [
      [{ error: true }, "spawn-failed"],
      [{ chunks: [GOOD], code: 1 }, "exit-nonzero"],
      [{ chunks: ["SECRET-OUTPUT"], code: 0 }, "output-refused"],
      [{ chunks: ["a".repeat(9000)] }, "output-refused"],
    ];
    for (const [script, reason] of cases) {
      const { d, log } = deps(script);
      expect(await rigEvidence(d)).toBe(RIG_UNAVAILABLE);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith({ kind: "rig-evidence-failed", issue: 7, reason });
    }
    const t = deps({ chunks: [] }, { start: () => { throw new Error("nope"); } });
    expect(await rigEvidence(t.d)).toBe(RIG_UNAVAILABLE);
    expect(t.log).toHaveBeenCalledWith({ kind: "rig-evidence-failed", issue: 7, reason: "spawn-failed" });
  });
  it("reads at most 4096 bytes", async () => {
    const { d, kill } = deps({ chunks: ["a".repeat(100000)], hang: false });
    await rigEvidence(d);
    expect(kill).toHaveBeenCalled();
  });
  it("stops a process that never exits at the time limit", async () => {
    const { d, timers, kill, log } = deps({ hang: true });
    const p = rigEvidence(d);
    await Promise.resolve();
    expect(timers[0]!.ms).toBe(RIG_TIMEOUT_MS);
    timers[0]!.fn();
    expect(await p).toBe(RIG_UNAVAILABLE);
    expect(kill).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith({ kind: "rig-evidence-failed", issue: 7, reason: "timeout" });
  });
  it("never throws when the log throws", async () => {
    const { d } = deps({ chunks: ["x"] }, { log: () => { throw new Error("log"); } });
    expect(await rigEvidence(d)).toBe(RIG_UNAVAILABLE);
  });
});
