// The frame reader, the QR reader, the portal driver, the adapter probe, the parsers and portal-screen (spec 280 AC-9).
import { existsSync, mkdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { assembleDump, DUMP_HEADER, withhold, withheldLine } from "../src/frame.ts";
import { readFrame } from "../src/frame.ts";
import { loadConfig } from "../src/config.ts";
import { causeOf, isDriverLine, parseDiagAlloc, parseDiagClient, parseDiagHeap, type ProbeOutcome } from "../src/lines.ts";
import { checkBoardName, connectOnce, joinPortal, maskMacs, notTried, probeAdapter, scanFor, StepError, type Deps } from "../src/portal.ts";
import { readQr } from "../src/qr.ts";
import type { SerialSession } from "../src/serial.ts";
import { results } from "../src/suite/provisioning.ts";
import { portalScreen } from "../src/suite/portal-screen.ts";
import { suite } from "../src/suite/index.ts";
import { dumpLines } from "./dump-lines.ts";
import { banner, config, FakeClock, FakeNm, FakeSerial, NET, panelLine, portalFrame, PORTAL_PASSWORD, provisioning, SHA, type NmOptions } from "./fakes.ts";

const gradient = () => ({ width: 16, height: 8, data: Uint8Array.from({ length: 16 * 8 * 3 }, (_, i) => (i * 7) & 255) });

async function boardReplying(reply: (request: string) => string[]) {
  const clock = new FakeClock();
  const queue: string[] = [];
  const log = new Log();
  const session: SerialSession = {
    async nextLine(ms) {
      if (queue.length === 0) {
        clock.t += ms;
        return null;
      }
      return queue.shift()!;
    },
    async close() {},
  };
  const board = new LiveBoard(session, clock, log, SHA, config, "interp", undefined, { writeLine: async (l) => void queue.push(...reply(l)) });
  return { board, log };
}

describe("the frame reader (AC-4 b)", () => {
  it("reassembles a dump and returns the frame and its header", async () => {
    const frame = gradient();
    const { board } = await boardReplying(() => dumpLines(frame, { unix_ms: 1700000000123, offset_s: 3600 }));
    const dump = await readFrame(board, 5);
    expect(dump.frame).toEqual(frame);
    expect(dump.header).toMatchObject({ id: 1, width: 16, height: 8, unix_ms: 1700000000123, offset_s: 3600, setup: "none", parts: 3 });
  });

  it("names a missing part, a bad hash, a wrong length, a refusal and no dump", async () => {
    const frame = gradient();
    await expect(readFrame((await boardReplying(() => dumpLines(frame, { drop: 2 }))).board, 5)).rejects.toThrow("missing part 2 of 3");
    await expect(readFrame((await boardReplying(() => dumpLines(frame, { sha: "0".repeat(64) }))).board, 5)).rejects.toThrow("does not match its sha256");
    const short = dumpLines(frame).slice(0, 3);
    short[0] = short[0]!.replace("parts=3", "parts=2");
    await expect(readFrame((await boardReplying(() => short)).board, 5)).rejects.toThrow("holds 288 bytes, not 384");
    await expect(readFrame((await boardReplying(() => ["panelator frame-dump state=busy"])).board, 5)).rejects.toThrow("state=busy");
    await expect(readFrame((await boardReplying(() => ["panelator frame-dump state=no-memory"])).board, 5)).rejects.toThrow("state=no-memory");
    await expect(readFrame((await boardReplying(() => [])).board, 5)).rejects.toThrow("no frame dump within 5 s");
  });

  it("withholds every dump line from the log and from a text", async () => {
    const lines = dumpLines(gradient(), { id: 4 });
    const { board, log } = await boardReplying(() => lines);
    await readFrame(board, 5);
    expect(log.text()).not.toContain("data=");
    expect(log.text()).not.toContain("sha256=");
    expect(log.text().split("\n").filter(Boolean)).toEqual(["panelator frame-dump id=4 (withheld)"]);
    expect(withhold(`a\n${lines.join("\n")}\nb`)).toBe("a\npanelator frame-dump id=4 (withheld)\nb");
    expect(withheldLine("panelator frame-dump state=busy")).toBe("panelator frame-dump id=? (withheld)");
    expect(DUMP_HEADER.test(lines[0]!)).toBe(true);
    expect(() => assembleDump({ id: 1, width: 1, height: 1, unix_ms: 0, offset_s: 0, setup: "none", sha256: "0", parts: 1 }, [])).toThrow("missing part 1");
  });
});

describe("the QR reader (AC-4 c)", () => {
  it("decodes the committed portal frame", () => {
    expect(readQr(portalFrame())).toBe(`WIFI:T:WPA;S:panelator-a1b2;P:${PORTAL_PASSWORD};;`);
    expect(readQr(gradient())).toBeNull();
  });
});

describe("the parsers of the diagnostic lines (AC-3, AC-4 f)", () => {
  it("reads the memory line, the client line and the driver's lines", () => {
    expect(parseDiagHeap("panelator portal-diag heap internal=1 dma=2 largest=3")).toEqual({ internal: 1, dma: 2, largest: 3 });
    expect(parseDiagHeap("panelator portal-diag heap internal=1 dma=2")).toBeNull();
    expect(parseDiagAlloc("panelator portal-diag alloc refused=3 min=24 max=4096 caps=00001c0a")).toEqual({ refused: 3, min: 24, max: 4096, caps: 0x1c0a });
    for (const bad of [
      "panelator portal-diag alloc refused=3 min=24 max=4096 caps=1c0a",
      "panelator portal-diag alloc refused=3 min=24 max=4096 caps=00001C0A",
      "panelator portal-diag alloc refused=3 min=24 max=4096",
      "panelator portal-diag alloc refused=x min=24 max=4096 caps=00001c0a",
      " panelator portal-diag alloc refused=3 min=24 max=4096 caps=00001c0a",
      "panelator portal-diag alloc refused=3 min=24 max=4096 caps=00001c0a extra",
      "panelator portal-diag heap internal=1 dma=2 largest=3",
    ]) expect(parseDiagAlloc(bad), bad).toBeNull();
    expect(loadConfig().expected.provisioning.portal_largest_min).toBe(2048);
    expect(parseDiagClient("panelator portal-diag client=joined aid=1 stations=1")).toEqual({ client: "joined", aid: 1, stations: 1 });
    expect(parseDiagClient("panelator portal-diag client=left aid=2 stations=0")).toEqual({ client: "left", aid: 2, stations: 0 });
    expect(parseDiagClient("panelator portal-diag client=gone aid=2 stations=0")).toBeNull();
    expect(isDriverLine("W (1234) wifi:alloc eb len=1 type=2 fail")).toBe(true);
    expect(isDriverLine("E (1234) wifi:x")).toBe(true);
    expect(isDriverLine("I (1234) wifi:x")).toBe(false);
    expect(isDriverLine("panelator portal state=up ssid=panelator-a1b2")).toBe(false);
  });
});

describe("the cause of a failed join (AC-8)", () => {
  const board = { diag: true, clientJoined: 0, driverLines: 0 };
  const joined: ProbeOutcome = { kind: "joined", chan: 6 };
  it("applies the rows in order: open, adapter, board", () => {
    expect(causeOf({ step: "scan" }, joined, board).cause).toBe("open");
    expect(causeOf({ step: "scan" }, { kind: "failed", text: "x" }, board).cause).toBe("open");
    expect(causeOf({ step: "join" }, { kind: "unlisted" }, board).cause).toBe("open");
    expect(causeOf({ step: "join" }, { kind: "failed", text: "x" }, board).cause).toBe("adapter");
    expect(causeOf({ step: "join" }, joined, { ...board, clientJoined: 1 })).toMatchObject({ cause: "board", boardReason: "saw-client" });
    expect(causeOf({ step: "join" }, joined, { ...board, driverLines: 2 })).toMatchObject({ cause: "board", boardReason: "driver" });
    expect(causeOf({ step: "join" }, joined, board)).toMatchObject({ cause: "board", boardReason: "silent" });
    expect(causeOf({ step: "join" }, joined, { ...board, diag: false })).toMatchObject({ cause: "board", boardReason: "no-diag" });
  });
});

const secrets = (nm: FakeNm) => nm.calls.flat();
function deps(nm: FakeNm, seconds = 6): Deps & { clock: FakeClock } {
  const clock = new FakeClock();
  return { run: nm.run, iface: "wlan1", seconds, now: clock.now, sleep: clock.sleep, clock };
}

describe("the portal driver and the probe (AC-5, AC-7)", () => {
  it("scans before the join, joins on the portal interface only, and cleans up", async () => {
    const nm = new FakeNm({ device: true });
    const out = await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
    expect(out).toMatchObject({ kind: "ok", left: [] });
    const verbs = nm.calls.map((c) => c.slice(1, 4).join(" "));
    expect(verbs.findIndex((v) => v.startsWith("device wifi rescan"))).toBeLessThan(verbs.findIndex((v) => v.startsWith("connection add")));
    const add = nm.calls.find((c) => c[2] === "add")!;
    expect(add).toEqual(expect.arrayContaining(["connection.interface-name", "wlan1", "connection.autoconnect", "no", "ipv4.never-default", "yes", "ipv4.ignore-auto-dns", "yes", "ipv6.method", "disabled", "wifi-sec.psk-flags", "2"]));
    expect(nm.calls.every((c) => !c.includes("wlan0"))).toBe(true);
    expect(secrets(nm).some((a) => a.includes(PORTAL_PASSWORD))).toBe(false);
    expect(nm.files).toEqual([{ mode: 0o600, dirMode: 0o700, content: `802-11-wireless-security.psk:${PORTAL_PASSWORD}\n` }]);
    expect(nm.calls.map((c) => c.slice(1, 3).join(" "))).toEqual(expect.arrayContaining(["connection down", "connection delete"]));
    expect(nm.live.size).toBe(0);
  });

  it("lists a network first seen by the second scan, and fails at the scan step for one never listed, making no connection", async () => {
    const second = new FakeNm({ device: true, portalFrom: 2 });
    expect((await joinPortal(deps(second), "panelator-a1b2", PORTAL_PASSWORD)).kind).toBe("ok");
    expect(second.calls.filter((c) => c[3] === "rescan")).toHaveLength(2);
    const never = new FakeNm({ device: true, portalFrom: Infinity });
    const out = await joinPortal(deps(never), "panelator-a1b2", PORTAL_PASSWORD);
    expect(out).toMatchObject({ kind: "failed", step: "scan" });
    expect(never.calls.some((c) => c[2] === "add")).toBe(false);
  });

  it("names the step, the subcommand, the exit code and the error text of a failed join, and cleans up", async () => {
    const nm = new FakeNm({ device: true, portalError: "Error: Connection activation failed: (5) Secrets were required", kernel: "wlan1: send auth to aa:bb:cc:dd:ee:ff (try 1/3)\nwlan1: authentication with aa:bb:cc:dd:ee:ff timed out\nother: x" });
    const out = await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
    expect(out).toMatchObject({ kind: "failed", step: "join", left: [], seen: "signal=80 chan=1" });
    if (out.kind !== "failed") throw new Error();
    expect(out.text).toContain("join: nmcli connection up exited 1: Error: Connection activation failed");
    expect(out.kernel).toEqual(["wlan1: send auth to <mac> (try 1/3)", "wlan1: authentication with <mac> timed out"]);
    expect(nm.live.size).toBe(0);
    expect(nm.files).toHaveLength(1);
    expect(secrets(nm).some((a) => a.includes(PORTAL_PASSWORD))).toBe(false);
  });

  it("uses unique owned profiles even when a fixed-name profile already exists", async () => {
    const nm = new FakeNm({ device: true });
    nm.live.add("panelator-hil-portal");
    await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
    await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
    const adds = nm.calls.filter((c) => c[2] === "add");
    const names = adds.map((c) => c[c.indexOf("con-name") + 1]);
    expect(new Set(names).size).toBe(2);
    expect(nm.live).toEqual(new Set(["panelator-hil-portal"]));
  });

  it("continues every cleanup operation when down or delete throws", async () => {
    for (const step of ["down", "delete"]) {
      const nm = new FakeNm({ device: true });
      const run = nm.run;
      nm.run = async (cmd, args, opts) => {
        if (args[0] === "connection" && args[1] === step) throw new Error("transport failed");
        return run(cmd, args, opts);
      };
      const out = await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
      expect(out.left.length).toBe(step === "delete" ? 1 : 0);
      expect(nm.files).toHaveLength(1);
      const up = nm.calls.find((c) => c.includes("passwd-file"))!;
      expect(existsSync(up[up.indexOf("passwd-file") + 1]!)).toBe(false);
    }
  });

  it("reports a failed probe scan as adapter=failed, not an unlisted network", async () => {
    const nm = new FakeNm({ device: true });
    const d = deps(nm);
    d.run = async () => ({ code: 7, stdout: "", stderr: "scan refused" });
    const out = await probeAdapter(d, NET);
    expect(out.outcome).toMatchObject({ kind: "failed", text: expect.stringMatching(/nmcli device wifi (rescan|list) exited 7: scan refused/) });
    expect(nm.live.size).toBe(0);
  });

  it("reports what it could not remove", async () => {
    const nm = new FakeNm({ device: true, deleteFails: true });
    const out = await joinPortal(deps(nm), "panelator-a1b2", PORTAL_PASSWORD);
    expect(out.left.join(" ")).toContain("the connection panelator-hil-portal");
  });

  it("removes the password directory, and makes no command for a name that is not the printed form", async () => {
    const dirs: string[] = [];
    const nm = new FakeNm({ device: true });
    await connectOnce({ ...deps(nm), tmp: () => { const d = `${process.env.TMPDIR ?? "/tmp"}/hil-test-${dirs.length}-${Date.now()}`; dirs.push(d); mkdirSync(d); return d; } }, { name: "n", ssid: "s", psk: "p", probe: false });
    expect(existsSync(dirs[0]!)).toBe(false);
    const none = new FakeNm({ device: true });
    expect((await joinPortal(deps(none), "x; rm -rf /", "pw")).kind).toBe("failed");
    expect(none.calls).toEqual([]);
    expect(checkBoardName("panelator-a1b2")).toBe(true);
    expect(checkBoardName("panelator-A1B2")).toBe(false);
  });

  it("probes the rig's network on 2.4 GHz with no address, by a password file", async () => {
    const nm = new FakeNm({ device: true });
    const out = await probeAdapter(deps(nm), NET);
    expect(out.outcome).toEqual({ kind: "joined", chan: 6 });
    const add = nm.calls.find((c) => c[2] === "add")!;
    expect(add).toEqual(expect.arrayContaining(["802-11-wireless.band", "bg", "ipv4.method", "disabled", "ipv6.method", "disabled", "ipv4.never-default", "yes"]));
    expect(nm.files[0]).toMatchObject({ mode: 0o600, dirMode: 0o700, content: `802-11-wireless-security.psk:${NET.psk}\n` });
    expect(secrets(nm).some((a) => a.includes(NET.psk))).toBe(false);
    expect(nm.live.size).toBe(0);
  });

  it("probes an open network with no security setting, and reports failed and unlisted", async () => {
    const open = new FakeNm({ device: true });
    await probeAdapter(deps(open), { ssid: NET.ssid, psk: "" });
    expect(open.calls.find((c) => c[2] === "add")).not.toContain("wifi-sec.key-mgmt");
    expect(open.files).toEqual([]);
    const bad = new FakeNm({ device: true, probeError: `Error: activation of ${NET.ssid} failed aa:bb:cc:dd:ee:ff` });
    const failed = await probeAdapter(deps(bad), NET);
    expect(failed.outcome).toMatchObject({ kind: "failed" });
    expect(JSON.stringify(failed.outcome)).not.toContain(NET.ssid);
    expect(JSON.stringify(failed.outcome)).not.toContain("aa:bb");
    expect(bad.live.size).toBe(0);
    for (const rigFreq of [null, 5180]) {
      const nm = new FakeNm({ device: true, rigFreq });
      expect((await probeAdapter(deps(nm), NET)).outcome).toEqual({ kind: "unlisted" });
      expect(nm.calls.some((c) => c[2] === "add")).toBe(false);
    }
  });

  it("tries nothing without a device, with the device in use, or with the rig in the board's network", async () => {
    expect(await notTried(new FakeNm().run, "wlan1", NET.host)).toBe("no-device");
    expect(await notTried(new FakeNm({ device: true, busy: true }).run, "wlan1", NET.host)).toBe("in-use");
    expect(await notTried(new FakeNm({ device: true }).run, "wlan1", "192.168.4.9")).toBe("rig-host");
    expect(await notTried(new FakeNm({ device: true }).run, "wlan1", NET.host)).toBeNull();
    expect(maskMacs("a AA-BB-CC-DD-EE-FF b 01:23:45:67:89:ab")).toBe("a <mac> b <mac>");
    expect(await scanFor(deps(new FakeNm({ device: true })), "nothing-here")).toBeInstanceOf(StepError);
  });
});

/** The board of portal-screen: its lines are the portal chunk of the fakes with `extra` printed during the join. */
async function scenario(over: { nm?: NmOptions; extra?: string[]; during?: string[]; probe?: string[]; after?: string[]; noDiag?: boolean; frame?: ReturnType<typeof portalFrame> | null; relay?: boolean; resetButton?: string; host?: string; mutate?: (lines: string[]) => string[] } = {}) {
  const clock = new FakeClock();
  const portal = provisioning(SHA).portal.filter((l) => l !== "reboot" && !(over.noDiag && l.includes("portal-diag")));
  let lines = [panelLine(), "panelator reset source=button nvs=ok storage=ok stack_min=1536", ...portal, ...(over.extra ?? []), `panelator status sha=${SHA} uptime_s=40 resets=0 free_heap=1 free_psram=1 frames=1 late=0 fps=60.00 frame_us_max=1`];
  if (over.mutate) lines = over.mutate(lines);
  const serial = new FakeSerial(clock, [lines]);
  serial.frame = over.frame === null ? undefined : (over.frame ?? portalFrame());
  const session = await serial.open("p", { reset: true });
  const log = new Log();
  const nm = new FakeNm({ device: true, ...over.nm,
    ...(over.during ? { onPortalUp: () => serial.inject(...over.during!) } : {}),
    ...(over.probe ? { onProbeUp: () => serial.inject(...over.probe!) } : {}),
    ...(over.after ? { onPortalDown: () => serial.inject(...over.after!) } : {}),
  });
  let written = 0;
  const board = new LiveBoard(session, clock, log, SHA, config, "interp", undefined, {
    holdBoot: (ms) => session.holdBoot!(ms),
    writeLine: (l) => session.write!(l),
    writeNetwork: async () => void written++,
  });
  board.commands = nm.run;
  board.wait = clock.sleep;
  if (over.relay !== false) {
    board.relay = { host: over.host ?? NET.host, port: NET.port, wifi: { ssid: NET.ssid, psk: NET.psk } } as unknown as BoardRelay;
  }
  results.set(board, new Map([["reset-button", (over.resetButton ?? "pass") as "pass"]]));
  await board.waitForLine(/panelator reset source=button/, 100);
  const outcome = await portalScreen.run(board);
  return { outcome, nm, log, board, serial, written: () => written };
}

const published = (r: Awaited<ReturnType<typeof scenario>>): string => `${JSON.stringify(r.outcome)}\n${r.log.text()}`;
const noLeak = (text: string, extra: string[] = []): void => {
  for (const bad of [PORTAL_PASSWORD, NET.psk, "data=", "sha256=", ...extra]) expect(text).not.toContain(bad);
  expect(text).not.toMatch(/([0-9a-f]{2}:){5}[0-9a-f]{2}/i);
};
const msg = (r: { outcome: { message?: string } }): string => r.outcome.message ?? "";

describe("portal-screen (AC-6, AC-7, AC-8)", () => {
  it("is followed by portal-join, after spec 235's six tests and spec 247's three", () => {
    expect(suite.at(-2)!.name).toBe("portal-join");
    expect(suite.at(-3)).toBe(portalScreen);
    expect(suite.slice(-12, -3).map((t) => t.name)).toEqual(["identity-created", "identity-kept", "claim-code", "reset-relay", "claim-claimed", "reset-button", "time-set", "time-rule", "time-cert-dates"]);
  });

  it("passes with join=ok and writes the network configuration back", async () => {
    const r = await scenario();
    expect(r.outcome.status).toBe("pass");
    expect(msg(r)).toContain("portal ssid=panelator-a1b2 qr=ok");
    expect(msg(r)).toContain("adapter=joined chan=6");
    expect(msg(r)).toContain("join=ok");
    expect(msg(r)).toContain("lowest internal=89000 dma=79000 largest=29000");
    expect(msg(r)).not.toContain("cause=");
    expect(r.serial.holds).toEqual([config.expected.provisioning.hold_long_s * 1000]);
    expect(r.written()).toBe(1);
    noLeak(published(r), [NET.ssid]);
  });

  it("makes no join and says why", async () => {
    expect(msg(await scenario({ nm: { device: false } }))).toContain("join=not-tried reason=no-device");
    expect(msg(await scenario({ nm: { busy: true } }))).toContain("join=not-tried reason=in-use");
    const rig = await scenario({ host: "192.168.4.7" });
    expect(msg(rig)).toContain("join=not-tried reason=rig-host");
    expect(rig.outcome.status).toBe("pass");
    expect(rig.nm.calls.some((c) => c[2] === "add")).toBe(false);
  });

  it("reads what the board printed during the probe and the join, status lines among it", async () => {
    const st = (n: number): string => `panelator status sha=${SHA} uptime_s=${n} resets=0 free_heap=1 free_psram=1 frames=1 late=0 fps=60.00 frame_us_max=1`;
    const heap = (n: number): string => `panelator portal-diag heap internal=${n} dma=${n} largest=${n}`;
    const r = await scenario({
      nm: { portalError: "Error: x" },
      during: [st(45), heap(7000), "panelator portal-diag client=joined aid=1 stations=1", st(50), heap(9000), "W (9) wifi:late", st(55)],
    });
    expect(msg(r)).toContain("client=joined x1 client=left x0");
    expect(msg(r)).toContain("cause=board reason=saw-client");
    expect(msg(r)).toContain("lowest internal=7000 dma=7000 largest=7000");
    noLeak(published(r));
  });

  it("excludes probe events, uses the first status after activation, and includes its heap sample", async () => {
    const st = (n: number) => `panelator status sha=${SHA} uptime_s=${n} resets=0 free_heap=1 free_psram=1 frames=1 late=0 fps=60.00 frame_us_max=1`;
    const r = await scenario({
      nm: { portalError: "activation failed" },
      probe: [st(41), "panelator portal-diag client=joined aid=9 stations=1", "W (1) wifi:probe-only"],
      during: [st(45), "panelator portal-diag heap internal=600 dma=500 largest=400", st(50), "W (2) wifi:late-join"],
      after: [st(55), "panelator portal-diag heap internal=0 dma=0 largest=0", "panelator portal-diag client=joined aid=2 stations=1", "W (3) wifi:after-boundary"],
    });
    expect(msg(r)).toContain("client=joined x0 client=left x0; driver lines 1 (W (2) wifi:late-join)");
    expect(msg(r)).toContain("cause=board reason=driver");
    expect(msg(r)).toContain("lowest internal=0 dma=0 largest=0");
    noLeak(published(r));
  });

  it("bounds the kernel's lines to the join when journalctl is refused and dmesg is read", async () => {
    const dmesg = [
      "1970-01-01T00:16:00,000000+00:00 wlan1: authenticated",
      "1970-01-01T00:16:00,500000+00:00 wlan1: associated",
      "1970-01-01T00:16:00,900000+00:00 wlan1: deauthenticating from aa:bb:cc:dd:ee:ff by local choice",
      "no timestamp wlan1: authenticated",
      "1970-01-01T23:00:00,000000+00:00 wlan1: authentication with aa:bb:cc:dd:ee:ff timed out",
    ].join("\n");
    const r = await scenario({ nm: { portalError: "Error: x", journalFails: true, dmesg } });
    const m = msg(r);
    expect(m).toContain("authentication with <mac> timed out");
    expect(m).not.toContain("deauthenticating");
    expect(m).not.toContain("associated");
    expect(m).not.toContain("no timestamp");
    const none = await scenario({ nm: { portalError: "Error: x", journalFails: true } });
    expect(msg(none)).toContain("kernel: no lines");
  });

  it("fails the join without failing the test, with each cause", async () => {
    const scanOnly = await scenario({ nm: { portalFrom: Infinity } });
    expect(scanOnly.outcome.status).toBe("pass");
    expect(msg(scanOnly)).toContain("join=failed step=scan");
    expect(msg(scanOnly)).toContain("cause=open");
    const adapter = await scenario({ nm: { probeError: "Error: no", portalError: "Error: Secrets were required" } });
    expect(msg(adapter)).toMatch(/adapter=failed .*join=failed step=join .*cause=adapter/);
    const unlisted = await scenario({ nm: { rigFreq: null, portalError: "Error: x" } });
    expect(msg(unlisted)).toContain("adapter=unlisted");
    expect(msg(unlisted)).toContain("cause=open");
    const silent = await scenario({ nm: { portalError: "Error: x", kernel: "wlan1: authentication with aa:bb:cc:dd:ee:ff timed out" } });
    expect(msg(silent)).toContain("cause=board reason=silent");
    expect(msg(silent)).toContain("authentication with <mac> timed out");
    const saw = await scenario({ nm: { portalError: "Error: x" }, during: ["panelator portal-diag client=joined aid=1 stations=1", "panelator portal-diag client=left aid=1 stations=0"] });
    expect(msg(saw)).toContain("client=joined x1 client=left x1");
    expect(msg(saw)).toContain("cause=board reason=saw-client");
    const driver = await scenario({ nm: { portalError: "Error: x" }, during: ["W (1) wifi:alloc eb len=12 type=2 fail 192.168.4.2 aa:bb:cc:dd:ee:ff", "E (2) wifi:b", "W (3) wifi:c", "W (4) wifi:d"] });
    expect(msg(driver)).toContain("driver lines 4 (W (1) wifi:alloc eb len=12 type=2 fail <ip> <mac> | E (2) wifi:b | W (3) wifi:c)");
    expect(msg(driver)).toContain("cause=board reason=driver");
    noLeak(published(driver));
    expect(msg(driver)).not.toContain("192.168.4.2");
    const none = await scenario({ nm: { portalError: "Error: x" }, noDiag: true });
    expect(msg(none)).toContain("diag=off");
    expect(msg(none)).toContain("cause=board reason=no-diag");
  });

  it("holds the wipe's stack margin (spec 438 AC-4)", async () => {
    const stack = (to: string) => (l: string[]) => l.map((x) => (x.startsWith("panelator reset source=button") ? `panelator reset source=button nvs=ok storage=ok${to}` : x));
    for (const ok of [" stack_min=1536", " stack_min=1024"]) expect((await scenario({ mutate: stack(ok) })).outcome.status).toBe("pass");
    const low = await scenario({ mutate: stack(" stack_min=1023") });
    expect(low.outcome.status).toBe("fail");
    expect(msg(low)).toContain("the wipe left stack_min=1023 bytes of the button task's stack, under 1024");
    const none = await scenario({ mutate: stack("") });
    expect(none.outcome.status).toBe("fail");
    expect(msg(none)).toContain("the wipe left stack_min=none bytes of the button task's stack, under 1024");
  });

  it("fails naming the step, with the board's lines and no dump", async () => {
    const noNet = await scenario({ mutate: (l) => l.filter((x) => !x.startsWith("panelator net config=ok") && !x.includes("netLine") && !/^panelator net config=ok/.test(x)) });
    expect(noNet.outcome.status).toBe("fail");
    expect(msg(noNet)).toContain("net config=ok");
    expect(noNet.written()).toBe(1);
    const noPortal = await scenario({ mutate: (l) => l.filter((x) => !x.startsWith("panelator portal state=up")) });
    expect(msg(noPortal)).toContain("no portal state=up line");
    const bad = await scenario({ frame: gradient() as never });
    expect(bad.outcome.status).toBe("fail");
    const none = await scenario({ frame: null });
    expect(msg(none)).toContain("no frame dump within");
    expect(msg(none)).not.toContain("data=");
    const wrongName = await scenario({ mutate: (l) => l.map((x) => x.replace("ssid=panelator-a1b2", "ssid=panelator-c3d4")) });
    expect(msg(wrongName)).toContain("QR code names another network");
    // A failing run publishes no dump data, password, passphrase or MAC address either: its outcome and its log (AC-9).
    for (const failing of [noNet, noPortal, bad, none, wrongName]) {
      expect(failing.outcome.status).toBe("fail");
      noLeak(published(failing));
    }
  });

  it("fails on a secret in a line, naming the kind and never the value", async () => {
    const pw = await scenario({ extra: [`panelator note ${PORTAL_PASSWORD}`] });
    expect(pw.outcome.status).toBe("fail");
    expect(msg(pw)).toContain("holds the portal's password");
    expect(msg(pw)).not.toContain(PORTAL_PASSWORD);
    noLeak(published(pw));
    const psk = await scenario({ extra: [`panelator note ${NET.psk}`] });
    expect(msg(psk)).toContain("holds the rig's WiFi passphrase");
    expect(msg(psk)).not.toContain(NET.psk);
    const ssid = await scenario({ extra: [`W (1) wifi:${NET.ssid}`] });
    expect(msg(ssid)).toContain("holds the rig's network name");
    expect(msg(ssid)).not.toContain(NET.ssid);
  });

  it("fails when a connection is left behind, and does not hide it in a passing message", async () => {
    const r = await scenario({ nm: { deleteFails: true } });
    expect(r.outcome.status).toBe("fail");
    expect(msg(r)).toContain("could not remove");
    expect(msg(r)).toContain("panelator-hil-probe");
  });

  it("is skipped, touching nothing, when reset-button did not pass or the run has no relay rig", async () => {
    const a = await scenario({ resetButton: "fail" });
    expect(a.outcome).toMatchObject({ status: "skip" });
    expect(a.serial.holds).toEqual([]);
    expect(a.written()).toBe(0);
    const b = await scenario({ relay: false });
    expect(b.outcome).toMatchObject({ status: "skip" });
    expect(b.serial.holds).toEqual([]);
    expect(b.written()).toBe(0);
  });
});
