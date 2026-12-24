import { describe, expect, it, vi } from "vitest";
import { buildRigContext, hostKind, HISTORY_MAX, runCommand, type CommandIo, type RigContextDeps } from "../src/rig-context.ts";
import { baseRecord, CANARIES, canaryRecord, NOW } from "../../hardware-check/test/fixtures/records.ts";
import { LIMITS_LINE, OPTICAL_SENTENCES } from "../../hardware-check/src/stage-context.ts";

const ok = (v: unknown) => ({ ok: true as const, value: v });
const rec = (rig: Record<string, unknown> = {}) => {
  const r = baseRecord() as { rig: Record<string, unknown> };
  Object.assign(r.rig, rig);
  return ok(r);
};
const iso = (offsetS: number) => new Date(NOW.getTime() + offsetS * 1000).toISOString();

function mk(over: Partial<RigContextDeps> & { names?: string[] } = {}) {
  const list = vi.fn(() => over.names ?? ["usb-bridge1"]);
  const exists = vi.fn(() => true);
  const deps: RigContextDeps = {
    now: NOW,
    declared: true,
    env: {},
    port: { env: {}, prefixes: ["usb-bridge"], list, exists },
    record: rec(),
    ...over,
  };
  return { deps, list, exists };
}
function memHistory(initial: string | null) {
  const h = { text: initial, writes: 0, read: () => h.text, write: (t: string) => { h.writes++; h.text = t; } };
  return h;
}

describe("AC-1 hostKind", () => {
  it("names the host", () => {
    expect(hostKind(true, {})).toBe("rig-host");
    expect(hostKind(false, {})).toBe(null);
    expect(hostKind(true, { RUNNER_ENVIRONMENT: "github-hosted" })).toBe("cloud-runner");
    expect(hostKind(false, { GITHUB_ACTIONS: "true" })).toBe("cloud-runner");
    expect(hostKind(true, { GITHUB_ACTIONS: "true" })).toBe("cloud-runner");
    expect(hostKind(true, { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "self-hosted" })).toBe("rig-host");
    expect(hostKind(true, { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" })).toBe("cloud-runner");
    expect(hostKind(false, { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "self-hosted" })).toBe(null);
  });
});

describe("AC-2 and AC-3 what is looked at", () => {
  it("rig host looks once and adds its entry", () => {
    const { deps, list } = mk();
    const r = buildRigContext(deps);
    expect(list).toHaveBeenCalledTimes(1);
    expect(r.summary.host_observation).toMatchObject({ status: "available", serial: "candidate", latest: { observed_at: NOW.toISOString(), serial: "candidate" } });
    expect(r.text).toContain("serial candidate");
  });
  it("cloud runner reads nothing and adds one unknown entry", () => {
    const { deps, list, exists } = mk({ env: { RUNNER_ENVIRONMENT: "github-hosted", PANELATOR_HIL_PORT: "/dev/ttyUSB9" }, names: [] });
    const r = buildRigContext(deps);
    expect(list).not.toHaveBeenCalled();
    expect(exists).not.toHaveBeenCalled();
    expect(r.summary.host_observation).toMatchObject({ latest: null, other_host: 1, serial: "unknown" });
    expect(r.summary.conflicts).not.toContain("reported-usb-observed-absent");
    expect(r.text).toContain("A cloud runner cannot observe the rig.");
  });
  it("an undeclared host reads nothing and adds nothing", () => {
    const { deps, list } = mk({ declared: false });
    const r = buildRigContext(deps);
    expect(list).not.toHaveBeenCalled();
    expect(r.summary.host_observation).toMatchObject({ latest: null, other_host: 0 });
  });
  it("ambiguous selects nothing", () => {
    const { deps, exists } = mk({ names: ["usb-bridge1", "usb-bridge2"] });
    const r = buildRigContext(deps);
    expect(exists).not.toHaveBeenCalled();
    expect(r.summary.host_observation).toMatchObject({ serial: "ambiguous" });
    expect(r.summary.conflicts).toEqual([]);
    expect(r.text).toContain("serial ambiguous");
    expect(r.text).toContain("No port is chosen");
  });
  it("never throws and passes no actions or units", () => {
    const { deps } = mk({ record: { ok: false, reason: "source-malformed" }, port: { env: {}, prefixes: [], list: () => { throw new Error("x"); }, exists: () => { throw new Error("y"); } } });
    const r = buildRigContext(deps);
    expect(r.summary.actions).toMatchObject({ status: "unavailable" });
    expect(r.summary.units).toMatchObject({ status: "unavailable" });
    expect(r.summary.host_observation).toMatchObject({ serial: "unknown" });
    const out = vi.spyOn(process.stdout, "write");
    const err = vi.spyOn(process.stderr, "write");
    buildRigContext(mk().deps);
    expect(out).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    out.mockRestore();
    err.mockRestore();
  });
});

describe("AC-5 observation history", () => {
  it("adds this run's entry, keeps the newest candidate and caps at HISTORY_MAX", () => {
    const old = Array.from({ length: 30 }, (_, i) => ({ host: "rig-host", observed_at: iso(-1000 - i * 10), serial: "absent" }));
    old.push({ host: "rig-host", observed_at: iso(-100000), serial: "candidate" });
    const h = memHistory(JSON.stringify(old));
    const { deps } = mk({ history: h, names: [] });
    const r = buildRigContext(deps);
    const written = JSON.parse(h.text!);
    expect(written).toHaveLength(HISTORY_MAX);
    expect(written.some((e: any) => e.serial === "candidate")).toBe(true);
    expect(written[written.length - 1]).toEqual({ host: "rig-host", observed_at: NOW.toISOString(), serial: "absent" });
    expect(r.summary.host_observation).toMatchObject({ serial: "absent", last_candidate: { observed_at: iso(-100000) } });
    expect(r.text).toContain("last_candidate");
  });
  it("reads bad files and entries as absent", () => {
    const good = { host: "rig-host", observed_at: iso(-10), serial: "candidate" };
    for (const text of [null, "{", "{}", "[1]", "x".repeat(70000), JSON.stringify([{ ...good, extra: 1 }, { host: "cloud-runner", observed_at: iso(-5), serial: "candidate" }, { ...good, serial: "bogus" }, { ...good, observed_at: "nope" }])]) {
      const h = memHistory(text);
      const r = buildRigContext(mk({ history: h, declared: false }).deps);
      expect(r.summary.host_observation).toMatchObject({ latest: null });
    }
    const h = memHistory(JSON.stringify([good]));
    expect(buildRigContext(mk({ history: h, declared: false }).deps).summary.host_observation).toMatchObject({ latest: { serial: "candidate" } });
  });
  it("drops entries more than 120 s ahead, and writes nothing without a history or off the rig host", () => {
    const h = memHistory(JSON.stringify([{ host: "rig-host", observed_at: iso(500), serial: "candidate" }]));
    buildRigContext(mk({ history: h }).deps);
    expect(JSON.parse(h.text!)).toHaveLength(1);
    expect(JSON.parse(h.text!)[0].observed_at).toBe(NOW.toISOString());
    const h2 = memHistory("[]");
    buildRigContext(mk({ history: h2, declared: false }).deps);
    expect(h2.writes).toBe(0);
    buildRigContext(mk().deps);
  });
  it("a failed write changes nothing else", () => {
    const bad = { read: () => null, write: () => { throw new Error("disk"); } };
    const a = buildRigContext(mk({ history: bad }).deps);
    const b = buildRigContext(mk().deps);
    expect(a.text).toBe(b.text);
  });
  it("shows a stale observation as past, with the last candidate", () => {
    const h = memHistory(JSON.stringify([{ host: "rig-host", observed_at: iso(-901), serial: "candidate" }]));
    const r = buildRigContext(mk({ history: h, declared: false }).deps);
    expect(r.summary.host_observation).toMatchObject({ serial: "unknown", freshness: "stale", last_candidate: { observed_at: iso(-901) } });
    expect(r.text).toContain("past and the present state unknown");
    expect(r.text).toContain(`last_candidate ${iso(-901)}`);
  });
});

describe("AC-6 the command", () => {
  const io = (over: Partial<CommandIo> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const files = new Map<string, string>();
    const full: CommandIo = {
      env: {}, now: () => NOW,
      port: mk().deps.port,
      record: () => rec(),
      openHistory: (f) => ({ read: () => files.get(f) ?? null, write: (t) => { files.set(f, t); } }),
      out: (s) => out.push(s), err: (s) => err.push(s), ...over,
    };
    return { full, out, err, files };
  };
  it("prints text or json and exits 0", () => {
    const a = io();
    expect(runCommand(["--rig-host"], a.full)).toBe(0);
    expect(a.out.join("")).toMatch(/^Rig evidence \(panelator-hardware-evidence version 1.*\n$/s);
    const b = io();
    expect(runCommand(["--rig-host", "--json", "--history", "h.json"], b.full)).toBe(0);
    expect(b.out).toHaveLength(1);
    expect(JSON.parse(b.out[0]!).schema).toBe("panelator-hardware-evidence");
    expect(b.out[0]!.trim().split("\n")).toHaveLength(1);
    expect(b.files.has("h.json")).toBe(true);
  });
  it("exits 2 for unknown flags or a history without a value", () => {
    for (const argv of [["--nope"], ["--history"], ["--history", "--json"]]) {
      const a = io();
      expect(runCommand(argv, a.full)).toBe(2);
      expect(a.out).toEqual([]);
    }
  });
  it("exits 1 with one fixed message", () => {
    const a = io({ record: () => { throw new Error("/secret/path ghp_X"); } });
    expect(runCommand([], a.full)).toBe(1);
    expect(a.err).toHaveLength(1);
    expect(a.err[0]).not.toMatch(/secret|ghp_|\//);
  });
});

describe("AC-7 the cases", () => {
  const usb = { connection: "usb-only", carrier_attached: false, panel_attached: false };
  it("USB only (#446), also with an old report and candidate history", () => {
    for (const reported_on of ["2026-12-15", "2025-11-20"]) {
      const hist = Array.from({ length: 10 }, (_, i) => ({ host: "rig-host", observed_at: iso(-(i + 1) * 86400), serial: "candidate" }));
      const r = buildRigContext(mk({ record: rec({ ...usb, reported_on }), history: memHistory(JSON.stringify(hist)) }).deps);
      expect(r.summary.host_observation).toMatchObject({ serial: "candidate" });
      expect(r.summary.reported_wiring).toMatchObject({ optical_checks: "unavailable" });
      expect(r.text).toContain(OPTICAL_SENTENCES.unavailable);
      expect(r.text).toContain(LIMITS_LINE);
      expect(r.text).not.toContain("reported-available");
    }
  });
  it("disconnected", () => {
    const r = buildRigContext(mk({ names: [] }).deps);
    expect(r.summary.host_observation).toMatchObject({ serial: "absent" });
    expect(r.summary.conflicts).toEqual(["reported-usb-observed-absent"]);
    expect(r.text).toContain("reported-usb-observed-absent");
    expect(r.text).toContain("connection usb-only");
    expect(r.text).toContain("serial absent");
    expect(r.summary.reported_wiring).toMatchObject({ optical_checks: "unavailable" });
  });
  it("an unreadable listing gives unknown", () => {
    const r = buildRigContext(mk({ port: { env: {}, prefixes: ["usb-bridge"], list: () => { throw new Error("denied"); }, exists: () => true } }).deps);
    expect(r.summary.host_observation).toMatchObject({ serial: "unknown" });
    expect(r.text).toContain("serial unknown");
    expect(r.text).not.toContain("serial absent");
  });
  it("stale evidence", () => {
    const r = buildRigContext(mk({ record: rec({ reported_on: "2026-11-23", connection: "external-power", carrier_attached: true, panel_attached: true }) }).deps);
    expect(r.summary.reported_wiring).toMatchObject({ freshness: "stale", optical_checks: "unknown" });
    expect(r.text).toContain("freshness stale");
  });
  it("a later explicit wiring change moves only the record's answer", () => {
    const at = (rig: Record<string, unknown>) => buildRigContext(mk({ record: rec(rig) }).deps);
    const a = at({ connection: "external-power", carrier_attached: true, panel_attached: true, reported_on: "2026-12-24" });
    expect(a.summary.reported_wiring).toMatchObject({ optical_checks: "reported-available" });
    expect(a.text).toContain(OPTICAL_SENTENCES["reported-available"]);
    expect(a.text).not.toContain(OPTICAL_SENTENCES.unavailable);
    const b = at({ connection: "usb-only", carrier_attached: true, panel_attached: true });
    expect(b.summary.conflicts).toContain("wiring-usb-only-with-attachment");
    expect(b.summary.reported_wiring).toMatchObject({ optical_checks: "unknown" });
    expect(b.text).toContain("wiring-usb-only-with-attachment");
    expect(b.text).toContain(OPTICAL_SENTENCES.unknown);
    const c = at({ panel_attached: null });
    expect(c.summary.reported_wiring).toMatchObject({ optical_checks: "unknown" });
    expect(c.text).toContain("- Optical checks: unknown;");
  });
  it("cloud runner with a declared rig host and an empty listing", () => {
    const r = buildRigContext(mk({ env: { RUNNER_ENVIRONMENT: "github-hosted" }, names: [] }).deps);
    expect(r.summary.host_observation).toMatchObject({ latest: null, other_host: 1 });
    expect(r.summary.conflicts).not.toContain("reported-usb-observed-absent");
  });
  it("holds no canary", () => {
    const seed = JSON.stringify(CANARIES.map((c) => ({ host: c, observed_at: c, serial: c })));
    const names = [CANARIES[6]!, ...CANARIES];
    const env = { PANELATOR_HIL_PORT: CANARIES[6] };
    const holdsNone = (over: Partial<RigContextDeps> & { names?: string[] }) => {
      const h = memHistory(seed);
      const made = mk({ record: ok(canaryRecord()), history: h, ...over });
      const r = buildRigContext(made.deps);
      const json = JSON.stringify(r.summary);
      for (const c of CANARIES) {
        expect(r.text).not.toContain(c);
        expect(json).not.toContain(c);
        expect(h.text).not.toContain(c);
      }
      return { ...made, r };
    };
    // Device names: without an override the probe lists the canary entries and matches them.
    const prefixes = [CANARIES[6]!.slice(0, 4)];
    const one = vi.fn(() => [CANARIES[6]!]);
    const single = holdsNone({ port: { env: {}, prefixes, list: one, exists: () => true } });
    expect(one).toHaveBeenCalled();
    expect(single.r.summary.host_observation).toMatchObject({ serial: "candidate" });
    const several = holdsNone({ port: { env: {}, prefixes: [""], list: () => names, exists: () => true } });
    expect(several.r.summary.host_observation).toMatchObject({ serial: "ambiguous" });
    // The port override: the canary is what observePort reads (port.env), and its findPort branch runs.
    for (const present of [true, false]) {
      const exists = vi.fn((_: string) => present);
      const port = { env, prefixes, list: () => names, exists };
      const forced = holdsNone({ env, port });
      expect(exists).toHaveBeenCalledWith(CANARIES[6]);
      expect(forced.r.summary.host_observation).toMatchObject({ serial: present ? "candidate" : "unknown" });
    }
  });
});
