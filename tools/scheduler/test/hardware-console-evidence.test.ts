import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { EVIDENCE_TIMEOUT_MS, HARDWARE_EVIDENCE_INTERVAL_MS, hardwareConsoleEvidence, MAX_EVIDENCE_BYTES } from "../src/hardware/console-evidence.ts";
import type { ChildOutcome, ChildRequest } from "../src/hardware/reminders.ts";
import { runConsoleEvidence } from "../../hil/src/console-evidence.ts";
import { baseRecord, CANARIES, NOW } from "../../hardware-check/test/fixtures/records.ts";
import { issue, routes, settled, setup } from "./helpers/loop-harness.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function document(): string {
  const out: string[] = [];
  runConsoleEvidence(["--history", "h", "--rig-host"], {
    env: {}, now: () => NOW, port: { env: {}, prefixes: ["usb"], list: () => ["usb-1"], exists: () => true },
    record: () => ({ ok: true, value: baseRecord() }), openHistory: () => ({ read: () => null, write: () => {} }), out: (s) => out.push(s), err: () => {},
  });
  return out.join("");
}
const GOOD = document();
const BLOCK = { register_dir: "/srv/fictional-register", zone: "UTC", hour: 9 };

function rig(over: { rigHost?: boolean; block?: typeof BLOCK } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-hwce-"));
  dirs.push(dir);
  let t = Date.parse("2026-12-24T12:00:00Z");
  const requests: ChildRequest[] = [];
  const logs: Record<string, unknown>[] = [];
  let child: ChildOutcome = { outcome: "ok", stdout: GOOD };
  const statePath = join(dir, "hardware", "console-evidence.json");
  const step = () =>
    hardwareConsoleEvidence({
      start: async (req) => { requests.push(req); return child; }, node: "/usr/bin/node", env: { PATH: "/bin", HOME: "/h" }, repoDir: "/repo",
      rigHost: over.rigHost ?? false, block: over.block, historyPath: join(dir, "rig.json"), statePath, now: () => new Date(t), log: (r) => logs.push(r),
    });
  return { dir, requests, logs, statePath, step, set: (c: ChildOutcome) => { child = c; }, tick: (ms: number) => { t += ms; }, read: () => JSON.parse(readFileSync(statePath, "utf8")) };
}

describe("AC-5 the step", () => {
  it("accepts a valid document and writes it with the read state", async () => {
    const r = rig();
    await r.step();
    expect(r.read()).toEqual({ read: { state: "ok", at: "2026-12-24T12:00:00.000Z" }, evidence: JSON.parse(GOOD) });
    expect(r.logs).toEqual([]);
    expect(readdirSync(dirname(r.statePath))).toEqual(["console-evidence.json"]);
  });
  it("starts the command with the history, the rig flag and the register flags only when configured", async () => {
    for (const o of [{}, { rigHost: true }, { block: BLOCK }, { rigHost: true, block: BLOCK }]) {
      const r = rig(o);
      await r.step();
      const q = r.requests[0]!;
      expect(q).toMatchObject({ command: "/usr/bin/node", cwd: "/repo", env: { PATH: "/bin", HOME: "/h" }, timeoutMs: EVIDENCE_TIMEOUT_MS, maxBytes: MAX_EVIDENCE_BYTES });
      expect(q.args).toEqual([
        "/repo/tools/hil/src/console-evidence.ts", "--history", join(r.dir, "rig.json"),
        ...(o.rigHost ? ["--rig-host"] : []), ...(o.block ? ["--register", BLOCK.register_dir, "--zone", "UTC", "--hour", "9"] : []),
      ]);
    }
  });
  it("records each failure reason and keeps the earlier evidence", async () => {
    const r = rig();
    await r.step();
    const earlier = r.read().evidence;
    const cases: [ChildOutcome, string][] = [
      [{ outcome: "spawn-failed" }, "spawn-failed"], [{ outcome: "timeout" }, "timeout"], [{ outcome: "exit-nonzero" }, "exit-nonzero"],
      [{ outcome: "output-refused" }, "output-refused"], [{ outcome: "ok", stdout: "not json\n" }, "output-refused"],
      [{ outcome: "ok", stdout: `${GOOD}${GOOD}` }, "output-refused"], [{ outcome: "ok", stdout: GOOD.replace('"version":5', '"version":4') }, "output-refused"],
      [{ outcome: "ok", stdout: GOOD.replace('"observations"', '"extra":1,"observations"') }, "output-refused"],
    ];
    for (const [c, reason] of cases) {
      r.logs.length = 0;
      r.set(c);
      r.tick(60_000);
      await r.step();
      expect(r.read()).toMatchObject({ read: { state: "failed", reason }, evidence: earlier });
      expect(r.logs).toEqual([{ kind: "hardware-console-evidence-failed", reason }]);
    }
  });
  it("writes evidence null when nothing was ever accepted", async () => {
    const r = rig();
    r.set({ outcome: "timeout" });
    await r.step();
    expect(r.read()).toEqual({ read: { state: "failed", at: "2026-12-24T12:00:00.000Z", reason: "timeout" }, evidence: null });
  });
  it("never throws and never leaks the output", async () => {
    const r = rig();
    r.set({ outcome: "ok", stdout: JSON.stringify({ x: CANARIES }) });
    await r.step();
    const s = r.read();
    expect(JSON.stringify([s, r.logs])).not.toContain(CANARIES[0]!);
    const t = rig();
    await hardwareConsoleEvidence({ ...{ start: async () => { throw new Error(CANARIES[1]!); }, node: "n", env: {}, repoDir: "/r", rigHost: false, historyPath: "h", statePath: t.statePath, now: () => new Date(), log: (x) => t.logs.push(x) } });
    expect(JSON.stringify(t.logs)).not.toContain(CANARIES[1]!);
    expect(t.read().read).toMatchObject({ state: "failed", reason: "spawn-failed" });
  });
});

describe("AC-5 the step in the tick", () => {
  const tickOnce = async (t: Awaited<ReturnType<typeof setup>>) => {
    const info = await t.s.tick();
    await settled(t.s);
    return info;
  };
  it("runs nothing and writes nothing without a console block", async () => {
    const t = await setup(routes([issue(1)]));
    const requests: ChildRequest[] = [];
    t.deps.hardwareConsoleEvidence = { start: async (q) => { requests.push(q); return { outcome: "ok", stdout: GOOD }; }, node: "/usr/bin/node", env: {} };
    delete (t.deps.cfg as any).console;
    await tickOnce(t);
    expect(requests).toEqual([]);
    expect(existsSync(t.paths.hardwareConsoleEvidence)).toBe(false);
  });
  it("runs on the first tick and then at most every ten minutes, with a console block", async () => {
    const t = await setup(routes([issue(1)]));
    (t.deps.cfg as any).console = { url: "https://example.invalid", credentials_path: "x", github_client_id: "", push_min_s: 30, long_poll_s: 25 };
    const requests: ChildRequest[] = [];
    t.deps.hardwareConsoleEvidence = { start: async (q) => { requests.push(q); return { outcome: "ok", stdout: GOOD }; }, node: "/usr/bin/node", env: { PATH: "/bin" } };
    await tickOnce(t);
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.args.slice(0, 3)).toEqual([join(t.deps.repoDir, "tools/hil/src/console-evidence.ts"), "--history", t.paths.rigObservations]);
    expect(existsSync(t.paths.hardwareConsoleEvidence)).toBe(true);
    t.setNow(new Date(t.deps.now().getTime() + HARDWARE_EVIDENCE_INTERVAL_MS - 1000));
    await tickOnce(t);
    expect(requests).toHaveLength(1);
    t.setNow(new Date(t.deps.now().getTime() + 1000));
    await tickOnce(t);
    expect(requests).toHaveLength(2);
  });
  it("leaves the tick's errors as they were when the starter throws", async () => {
    const base = await setup(routes([issue(1)]));
    const baseline = await tickOnce(base);
    const t = await setup(routes([issue(1)]));
    (t.deps.cfg as any).console = { url: "https://example.invalid", credentials_path: "x", github_client_id: "", push_min_s: 30, long_poll_s: 25 };
    t.deps.hardwareConsoleEvidence = { start: () => { throw new Error("sync"); }, node: "n", env: {} };
    const info = await tickOnce(t);
    expect(info.errors).toEqual(baseline.errors);
  });
});

describe("AC-5 the scheduler's sources import nothing from the two packages", () => {
  it("holds", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));
    for (const f of walk(root)) expect(readFileSync(f, "utf8"), f).not.toMatch(/from\s+["'][^"']*\/(hardware-check|hil)\//);
  });
  void mkdirSync; void writeFileSync;
});
