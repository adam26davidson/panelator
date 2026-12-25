import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { hardwareConsoleEvidence, HARDWARE_EVIDENCE_INTERVAL_MS, MAX_EVIDENCE_BYTES, type HardwareEvidenceDeps } from "../src/hardware/console-evidence.ts";
import type { ChildOutcome, ChildRequest } from "../src/hardware/reminders.ts";
import { validate } from "../src/schema/validate.ts";
import { issue, routes, settled, setup } from "./helpers/loop-harness.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const unav = (reason = "no-producer") => ({ status: "unavailable", reason });
function evidence(over: Record<string, unknown> = {}) {
  return {
    schema: "panelator-hardware-console", version: 1, observations: [{ observed_at: "2026-12-24T11:00:00.000Z", serial: "candidate" }],
    summary: {
      schema: "panelator-hardware-evidence", version: 5, generated_at: "2026-12-24T12:00:00.000Z",
      reported_wiring: unav(), host_observation: unav(), prototype: unav(), actions: unav(), units: unav(), order: unav(),
      reconciliation: unav(), acceptance: unav(), conflicts: [], issues: [],
    },
    ...over,
  };
}
const line = (v: unknown) => `${JSON.stringify(v)}\n`;
const BLOCK = { register_dir: "/srv/fictional-register", zone: "Europe/Berlin", hour: 9 };
const CANARY = "CANARY-ORD-998877";

function rig(opts: { rigHost?: boolean; reminders?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-hwev-"));
  dirs.push(dir);
  const statePath = join(dir, "state", "hardware", "console-evidence.json");
  const requests: ChildRequest[] = [];
  const logs: Record<string, unknown>[] = [];
  let child: ChildOutcome | (() => never) = { outcome: "spawn-failed" };
  let t = Date.parse("2026-12-24T12:00:00Z");
  const deps = (): HardwareEvidenceDeps => ({
    start: async (req) => {
      requests.push(req);
      if (typeof child === "function") child();
      return child as ChildOutcome;
    },
    node: "/usr/bin/node", env: { PATH: "/bin", HOME: "/home/fictional" }, repoDir: "/repo", rigHost: opts.rigHost ?? false,
    reminders: opts.reminders ? BLOCK : undefined, historyPath: "/state/rig-observations.json", statePath, now: () => new Date(t), log: (r) => logs.push(r),
  });
  return {
    requests, logs, statePath, step: () => hardwareConsoleEvidence(deps()),
    set: (c: ChildOutcome | (() => never)) => { child = c; },
    advance: (ms: number) => { t += ms; },
    state: () => JSON.parse(readFileSync(statePath, "utf8")),
  };
}

describe("AC-5 the step", () => {
  it("accepts a valid document and writes it with the read", async () => {
    const r = rig();
    r.set({ outcome: "ok", stdout: line(evidence()) });
    await r.step();
    expect(r.state()).toEqual({ read: { state: "ok", at: "2026-12-24T12:00:00.000Z" }, evidence: evidence() });
    expect(r.logs).toEqual([]);
    expect(readdirSync(dirname(r.statePath))).toEqual(["console-evidence.json"]);
  });
  it("starts the child with the arguments of its blocks", async () => {
    const plain = rig();
    await plain.step();
    expect(plain.requests[0]).toMatchObject({
      command: "/usr/bin/node", cwd: "/repo", env: { PATH: "/bin", HOME: "/home/fictional" }, timeoutMs: 10_000, maxBytes: 16384,
      args: ["/repo/tools/hil/src/console-evidence.ts", "--history", "/state/rig-observations.json"],
    });
    const both = rig({ rigHost: true, reminders: true });
    await both.step();
    expect(both.requests[0]!.args).toEqual([
      "/repo/tools/hil/src/console-evidence.ts", "--history", "/state/rig-observations.json", "--rig-host",
      "--register", BLOCK.register_dir, "--zone", "Europe/Berlin", "--hour", "9",
    ]);
    const rigOnly = rig({ rigHost: true });
    await rigOnly.step();
    expect(rigOnly.requests[0]!.args).toContain("--rig-host");
    expect(rigOnly.requests[0]!.args).not.toContain("--register");
  });
  it.each([
    [{ outcome: "spawn-failed" }, "spawn-failed"],
    [{ outcome: "timeout" }, "timeout"],
    [{ outcome: "exit-nonzero" }, "exit-nonzero"],
    [{ outcome: "output-refused" }, "output-refused"],
    [{ outcome: "ok", stdout: "not json\n" }, "output-refused"],
    [{ outcome: "ok", stdout: `${line(evidence())}${line(evidence())}` }, "output-refused"],
    [{ outcome: "ok", stdout: line({ ...evidence(), extra: CANARY }) }, "output-refused"],
    [{ outcome: "ok", stdout: line(evidence({ version: 2 })) }, "output-refused"],
    [{ outcome: "ok", stdout: " ".repeat(MAX_EVIDENCE_BYTES + 1) + line(evidence()) }, "output-refused"],
    [{ outcome: "ok", stdout: "" }, "output-refused"],
  ] as [ChildOutcome, string][])("a failed read (%j) keeps nothing and says %s", async (out, reason) => {
    const r = rig();
    r.set(out);
    await r.step();
    expect(r.state()).toEqual({ read: { state: "failed", at: "2026-12-24T12:00:00.000Z", reason }, evidence: null });
    expect(r.logs).toEqual([{ kind: "hardware-console-evidence-failed", reason }]);
  });
  it("a failure after an accepted read keeps the earlier evidence", async () => {
    const r = rig();
    r.set({ outcome: "ok", stdout: line(evidence()) });
    await r.step();
    r.advance(600_000);
    r.set({ outcome: "timeout" });
    await r.step();
    expect(r.state()).toEqual({ read: { state: "failed", at: "2026-12-24T12:10:00.000Z", reason: "timeout" }, evidence: evidence() });
  });
  it("a starter that throws is a spawn failure and the step never throws", async () => {
    const r = rig();
    r.set(() => { throw new Error(CANARY); });
    await expect(r.step()).resolves.toBeUndefined();
    expect(r.state().read.reason).toBe("spawn-failed");
  });
  it("a state path that cannot be written is logged without text and does not throw", async () => {
    const r = rig();
    const dir = dirname(dirname(r.statePath));
    writeFileSync(dir, "a file where the directory should be");
    r.set({ outcome: "ok", stdout: line(evidence()) });
    await expect(r.step()).resolves.toBeUndefined();
    expect(r.logs).toEqual([{ kind: "hardware-console-evidence-failed", reason: "step-error" }]);
  });
});

describe("AC-15 canaries", () => {
  it("no canary of a refused output reaches the log or the state file", async () => {
    for (const out of [{ outcome: "ok", stdout: `${CANARY}\n` }, { outcome: "ok", stdout: line({ ...evidence(), [CANARY]: CANARY }) }] as ChildOutcome[]) {
      const r = rig();
      r.set(out);
      await r.step();
      expect(JSON.stringify(r.logs)).not.toContain(CANARY);
      expect(readFileSync(r.statePath, "utf8")).not.toContain(CANARY);
    }
  });
});

describe("AC-5 in the tick", () => {
  const tickOnce = async (t: Awaited<ReturnType<typeof setup>>) => {
    await t.s.tick();
    await settled(t.s);
  };
  const consoleBlock = { url: "https://console.invalid", credentials_path: "/x", github_client_id: "", push_min_s: 30, long_poll_s: 25 };
  const starter = (requests: ChildRequest[]) => ({
    start: async (req: ChildRequest): Promise<ChildOutcome> => {
      requests.push(req);
      return { outcome: "ok", stdout: line(evidence()) };
    },
    node: "/usr/bin/node", env: { PATH: "/bin" },
  });

  it("starts no child without a console block", async () => {
    const t = await setup(routes([issue(1)]));
    const requests: ChildRequest[] = [];
    t.deps.cfg = { ...t.deps.cfg, console: undefined };
    t.deps.hardwareEvidence = starter(requests);
    await tickOnce(t);
    expect(requests).toEqual([]);
    expect(existsSync(t.paths.hardwareConsoleEvidence)).toBe(false);
  });
  it("starts no child without a starter though the block is there", async () => {
    const t = await setup(routes([issue(1)]));
    t.deps.cfg = { ...t.deps.cfg, console: consoleBlock };
    await tickOnce(t);
    expect(existsSync(t.paths.hardwareConsoleEvidence)).toBe(false);
  });
  it("runs on the first tick and then at most every ten minutes", async () => {
    const t = await setup(routes([issue(1)]));
    const requests: ChildRequest[] = [];
    t.deps.cfg = { ...t.deps.cfg, console: consoleBlock };
    t.deps.hardwareEvidence = starter(requests);
    await tickOnce(t);
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.args[0]).toBe(join(t.deps.repoDir, "tools/hil/src/console-evidence.ts"));
    expect(requests[0]!.args.slice(1, 3)).toEqual(["--history", t.paths.rigObservations]);
    expect(validate("hardware-console-evidence", JSON.parse(readFileSync(t.paths.hardwareConsoleEvidence, "utf8")).evidence).ok).toBe(true);
    t.setNow(new Date(t.deps.now().getTime() + HARDWARE_EVIDENCE_INTERVAL_MS - 60_000));
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    t.setNow(new Date(t.deps.now().getTime() + 60_000));
    await tickOnce(t);
    expect(requests).toHaveLength(2);
  });
});

describe("AC-5 the scheduler's sources import nothing from the two packages", () => {
  it("no import specifier under tools/scheduler/src reaches tools/hardware-check or tools/hil", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs)$/.test(n)) files.push(p);
      }
    };
    walk(root);
    const spec = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g;
    const bad: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(spec)) if (/(^|\/)(hardware-check|hil)(\/|$)/.test(m[1]!)) bad.push(`${f}: ${m[1]}`);
    }
    expect(files.length).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  });
});
