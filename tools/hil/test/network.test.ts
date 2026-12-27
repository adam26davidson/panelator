// The relay client's part of the harness (spec 182 AC-13 to AC-17), on the fake serial source, rig and network file.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { main } from "../src/cli.ts";
import type { BoardConfig } from "../src/config.ts";
import type { LinkProbe } from "../src/link.ts";
import { dockerNvs, flashArgs, nvsArgs, writeImageArgs } from "../src/docker.ts";
import { readFlasherArgs } from "../src/flasher-args.ts";
import { parseNet, parseRelay, parseStatus, parseTasks, parseWifi } from "../src/lines.ts";
import { netCsv, netFilePath, readNetFile, redactor, secretsOf } from "../src/net-config.ts";
import { nvsPartition, parsePartitionTable } from "../src/partition-table.ts";
import { genCertArgs, serveArgs } from "../src/relay-stub.ts";
import { runHil } from "../src/run.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import {
  banner, bootLines, certRetry, closed, config, connected, FakeClock, FakeFlasher, FakeNvs, FakeRelay, FakeSerial, gap, LARGE_TABLE, lengthened,
  longConsole, makeBuild, NET, netFile, netLine, netStatus, network, networkLines, rig, SHA, tasksLine, widgetStatus, wifiUp,
} from "./fakes.ts";

const NAMES = ["wifi-join", "net-cores", "relay-connect", "relay-traffic", "relay-reconnect"];
const boot = (over: Partial<ReturnType<typeof network>> = {}) => [
  ...bootLines(SHA).slice(0, -networkLines(SHA).length),
  ...networkLines(SHA, over),
];

/** The whole suite on a scripted serial line, with a fake rig; the outcomes by test name. */
async function run(lines: string[], relay = new FakeRelay(), over: Partial<BoardRelay> = {}, tests = suite, opts: { cfg?: BoardConfig; probe?: (clock: FakeClock) => LinkProbe; clock?: FakeClock } = {}) {
  const clock = opts.clock ?? new FakeClock();
  const session = await new FakeSerial(clock, [lines]).open("p", { reset: true });
  const board = new LiveBoard(session, clock, new Log(), SHA, opts.cfg ?? config, "interp", undefined, opts.probe ? { probe: opts.probe(clock) } : {});
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (o) => relay.start(o),
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir: "/run/certs",
    impostorDir: "/run/impostor",
    ...over,
  };
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of tests) outcomes[test.name] = await test.run(board);
  return outcomes;
}
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
const net = network(SHA);

describe("what the suite expects of the relay (AC-13)", () => {
  it("is configuration", () => {
    expect(config.expected.relay).toEqual({
      path: "/relay-stub", down_rate: 20, down_size: 1024, up_rate: 5, up_size: 64, rate_tolerance: 0.1, fps_tolerance: 1.5, down_s: 15,
      core1_tasks: ["render", "present", "IDLE1", "ipc1"], unpinned_tasks: [],
    });
    expect(config.timeouts_s).toMatchObject({ wifi: 45, relay_connect: 45, reconnect: 45, liveness: 45 });
  });

  it("parses the lines", () => {
    expect(parseNet(netLine())).toMatchObject({ config: "ok", host: NET.host, port: 8443, path: "/relay-stub", max_down: 16384 });
    expect(parseNet("panelator net config=missing")).toEqual({ config: "missing" });
    expect(parseNet("panelator net config=invalid key=ca")).toEqual({ config: "invalid", key: "ca" });
    expect(parseWifi(wifiUp)).toEqual({ state: "up", ip: "192.168.7.31", rssi: -51 });
    expect(parseWifi("panelator wifi state=down reason=201")).toEqual({ state: "down", reason: 201 });
    expect(parseRelay(connected)).toEqual({ state: "connected", attempt: 5, ms: 800 });
    expect(parseRelay(certRetry)).toEqual({ state: "retry", attempt: 4, error: "cert", in_ms: 5000 });
    expect(parseRelay(closed())).toEqual({ state: "closed", reason: "peer_closed", code: 1001, after_s: 40 });
    expect(parseTasks(tasksLine("a,b", ""))).toEqual({ core1: ["a", "b"], any: [] });
    expect(parseStatus(netStatus(SHA, 5))).toMatchObject({ net: "up", connects: 1, rx: 100, rx_bytes: 102700, tx: 25, tx_skipped: 0, stopped: 0 });
    expect(parseStatus(widgetStatus(SHA))).not.toHaveProperty("net");
    for (const parse of [parseNet, parseWifi, parseRelay, parseTasks]) expect(parse("panelator other")).toBeNull();
  });
});

describe("the five tests (AC-14, AC-15)", () => {
  it("run after runtime-steady, in order", () => {
    expect(suite.map((t) => t.name).slice(-29, -22)).toEqual(["runtime-steady", ...NAMES, "spike-load"]);
  });

  it("all pass on a healthy board, with the stubs asked for the configured traffic", async () => {
    const relay = new FakeRelay();
    const outcomes = await run(boot(), relay);
    expect(statuses(outcomes)).toEqual(["pass", "pass", "pass", "pass", "pass"]);
    expect(relay.stubs.map((s) => s.options.certDir)).toEqual(["/run/impostor", "/run/certs", "/run/certs", "/run/certs"]);
    expect(relay.stubs[1]!.options).toMatchObject({ host: NET.host, port: 8443, downRate: 20, downSize: 1024 });
    expect(relay.stubs.map((s) => s.signals)).toEqual([["SIGTERM"], ["SIGTERM"], ["SIGSTOP", "SIGKILL"], []]);
  });

  it("are skipped without a relay rig or a banner", async () => {
    const outcomes = await run(["nothing"]);
    expect(statuses(outcomes)).toEqual(["skip", "skip", "skip", "skip", "skip"]);
  });

  it.each([
    ["no net line", { join: [wifiUp] }, "no net line"],
    ["a missing configuration", { join: ["panelator net config=missing", wifiUp] }, "not config=ok"],
    ["another URL", { join: [netLine("10.0.0.9"), wifiUp] }, "not config=ok"],
    ["no wifi up", { join: [netLine()] }, "no wifi state=up"],
  ])("wifi-join fails with %s, and the rest are skipped", async (_name, over, message) => {
    const outcomes = await run([...bootLines(SHA).slice(0, -networkLines(SHA).length), ...over.join]);
    expect(outcomes["wifi-join"]).toMatchObject(failing(message));
    expect(statuses(outcomes).slice(1)).toEqual(["skip", "skip", "skip", "skip"]);
  });

  it("wifi-join fails with the reason nothing was written", async () => {
    const outcomes = await run(boot(), new FakeRelay(), { problem: "the network file is missing" });
    expect(outcomes["wifi-join"]).toMatchObject(failing("the network file is missing"));
  });

  it.each([
    ["no tasks line", [netLine(), wifiUp], "no tasks line"],
    ["a task on core 1", [netLine(), wifiUp, tasksLine("render,tiT")], "tiT on core 1"],
    ["an unpinned task", [netLine(), wifiUp, tasksLine("render", "Tmr_Svc")], "Tmr_Svc unpinned"],
  ])("net-cores fails with %s", async (_name, join, message) => {
    expect((await run(boot({ join })))["net-cores"]).toMatchObject(failing(message));
  });

  it.each([
    ["no certificate refusal", { connect: [connected] }, {}, "error=cert"],
    ["a connection to the impostor", { connect: [connected, certRetry] }, {}, "connected to the impostor"],
    ["no handshake_failed", {}, { silent: ["handshake_failed"] }, "no handshake_failed"],
    ["no connection", { connect: [certRetry], traffic: [], close: [], down: [], again: [], silent: [] }, {}, "no relay state=connected"],
    ["no connected event", {}, { silent: ["connected"] }, "emitted no connected"],
    ["a stub that does not start", {}, { failStart: true }, "did not start listening"],
  ])("relay-connect fails with %s", async (_name, over, rigOver, message) => {
    const outcomes = await run(boot(over), Object.assign(new FakeRelay(), rigOver));
    expect(outcomes["relay-connect"]).toMatchObject(failing(message));
    expect(outcomes["relay-connect"]).toMatchObject(failing("lines: "));
    expect(statuses(outcomes).slice(3)).toEqual(["skip", "skip"]);
  });

  const traffic = (third: Parameters<typeof netStatus>[2]) => ({ traffic: [netStatus(SHA, 20), netStatus(SHA, 25), netStatus(SHA, 30, third)] });
  it.each([
    ["too few frames down", traffic({ rx: 520 }), {}, "rx rose by 20"],
    ["a malformed frame", traffic({ rx_malformed: 1 }), {}, "rx_malformed rose by 1"],
    ["bytes that are not the frames'", traffic({ rx_bytes: 1 }), {}, "rx_bytes rose by"],
    ["too few frames up", traffic({ tx: 126 }), {}, "tx rose by 1"],
    ["no stats", {}, { silent: ["stats"] }, "no stats"],
    ["a malformed frame at the stub", {}, { stats: { received: 10, received_bytes: 660, malformed: 2 } }, "2 malformed"],
    ["nothing at the stub", {}, { stats: { received: 0, received_bytes: 0, malformed: 0 } }, "received nothing"],
    ["wrong bytes at the stub", {}, { stats: { received: 10, received_bytes: 640, malformed: 0 } }, "not 66 each"],
    ["a slower picture", traffic({ fps: "50.00" }), {}, "below the baseline"],
    ["a picture ahead of its rate", traffic({ fps: "61.00" }), {}, "runs ahead"],
    ["a picture that stopped", traffic({ frames: 1500 }), {}, "frames did not rise"],
    ["late frames", traffic({ late: 11 }), {}, "late rose by 11, at most 10.5"],
    ["a picture just past the margin", traffic({ fps: "58.40" }), {}, "below the baseline"],
    ["an older image", { traffic: [widgetStatus(SHA, 20), widgetStatus(SHA, 25)], close: [], down: [], again: [], silent: [] }, {}, "are missing"],
  ])("relay-traffic fails with %s", async (_name, over, rigOver, message) => {
    const outcomes = await run(boot(over), Object.assign(new FakeRelay(), rigOver));
    expect(outcomes["relay-traffic"]).toMatchObject(failing(message));
  });

  it("relay-traffic allows what sharing the caches costs, and the skipped frames that go with it (spec 182 section 5)", async () => {
    const outcomes = await run(boot(traffic({ fps: "58.50", late: 10 })));
    expect(outcomes["relay-traffic"]).toEqual({ status: "pass" });
  });

  it("relay-traffic waits for a window that is up throughout", async () => {
    const lines = [netStatus(SHA, 20), netStatus(SHA, 25, { net: "wifi" }), netStatus(SHA, 30, { connects: 2 }), netStatus(SHA, 35, { connects: 2 })];
    const outcomes = await run(boot({ traffic: lines }));
    expect(outcomes["relay-traffic"]).toEqual({ status: "pass" });
  });

  const down = (middle: Parameters<typeof netStatus>[2]) => ({
    down: [netStatus(SHA, 35, { net: "wifi" }), netStatus(SHA, 40, { net: "wifi", ...middle }), gap(20_000)],
  });
  it.each([
    ["no close", { close: [], down: [gap(20_000)], again: [], silent: [] }, "code=1001"],
    ["another close code", { close: [closed("peer_closed", 1000)], again: [], silent: [] }, "code=1001"],
    ["no window while down", { down: [netStatus(SHA, 35, { net: "wifi" }), gap(20_000)] }, "no window with net=wifi"],
    ["a picture slowed by reconnecting", down({ fps: "40.00" }), "below the baseline"],
    ["no reconnection", { again: [], silent: [] }, "after the close"],
    ["a count that did not rise", { again: [connected, netStatus(SHA, 50)] }, "connects is 1"],
    ["no timeout", { silent: [] }, "reason=timeout"],
    ["no reconnection after the loss", { silent: [closed("timeout", 0)] }, "after the silent loss"],
    ["a restart", { silent: [closed("timeout", 0), banner(SHA), connected] }, "restarted"],
    ["a reset count that rose", { again: [connected, netStatus(SHA, 50, { connects: 2, resets: 1 })] }, "resets changed"],
  ])("relay-reconnect fails with %s", async (_name, over, message) => {
    const outcomes = await run(boot(over));
    expect(outcomes["relay-traffic"]!.status).toBe("pass");
    expect(outcomes["relay-reconnect"]).toMatchObject(failing(message));
  });

  it("parses the relay's longest send and read, and a line without them", () => {
    expect(parseStatus(netStatus(SHA, 5, { relay_send_us_max: 0, relay_read_us_max: 4294967295 }))).toMatchObject({ relay_send_us_max: 0, relay_read_us_max: 4294967295 });
    const older = parseStatus(netStatus(SHA, 5, { relay_send_us_max: null, relay_read_us_max: null }));
    expect(older).toMatchObject({ net: "up", tx: 25 });
    expect(older).not.toHaveProperty("relay_send_us_max");
    expect(older).not.toHaveProperty("relay_read_us_max");
  });

  const held = "a read held the relay task for 200000 us, less than 200000 allowed";

  it("relay-traffic fails when a read held the loop for one up slot", async () => {
    const out = (await run(boot(traffic({ relay_read_us_max: 200_000 }))))["relay-traffic"];
    expect(out).toMatchObject(failing(held));
  });

  it("relay-traffic passes with a read just under one up slot, and judges the window's second line only", async () => {
    expect((await run(boot(traffic({ relay_read_us_max: 199_999 }))))["relay-traffic"]).toEqual({ status: "pass" });
    const lines = [netStatus(SHA, 20), netStatus(SHA, 25, { relay_read_us_max: 900_000 }), netStatus(SHA, 30)];
    expect((await run(boot({ traffic: lines })))["relay-traffic"]).toEqual({ status: "pass" });
  });

  it.each(["relay_send_us_max", "relay_read_us_max"] as const)("relay-traffic fails when %s is missing from a line of the window", async (field) => {
    for (const at of [1, 2]) {
      const lines = [20, 25, 30].map((up, i) => netStatus(SHA, up, i === at ? { [field]: null } : {}));
      const out = (await run(boot({ traffic: lines })))["relay-traffic"];
      expect(out).toMatchObject(failing(`the window's status lines lack ${field}: panelator status`));
    }
  });

  it("quotes the longest send and read of both lines in a failure by tx", async () => {
    const lines = [netStatus(SHA, 20), netStatus(SHA, 25, { relay_send_us_max: 11, relay_read_us_max: 12, free_internal: null }), netStatus(SHA, 30, { tx: 126, relay_send_us_max: 13, relay_read_us_max: 14, free_internal: null })];
    const out = (await run(boot({ traffic: lines })))["relay-traffic"];
    expect(out).toMatchObject({ status: "fail", message: expect.stringMatching(/^tx rose by 1, .*relay_send_us_max=11 relay_read_us_max=12 \| .*relay_send_us_max=13 relay_read_us_max=14\n/) });
  });

  it("judges no rendering without frame-rate's window, and says so", async () => {
    // No panel line, so frame-rate had no window. The other tests are left out: with nothing to find they would read on.
    const lines = boot().filter((l) => !l.startsWith("panelator panel "));
    const chosen = suite.filter((t) => t.name === "boot-banner" || NAMES.slice(0, 4).includes(t.name));
    const outcomes = await run(lines, new FakeRelay(), {}, chosen);
    expect(outcomes["relay-traffic"]).toEqual({ status: "pass", message: "rendering not judged: frame-rate had no window" });
  });

  it("judges the test pattern by spec 123's rule", async () => {
    const lines = boot(traffic({ fps: "59.00" })).filter((l) => !l.startsWith("panelator placement "));
    expect((await run(lines))["relay-traffic"]).toMatchObject(failing("expected 60 within 0.5"));
  });
});

describe("the network file (AC-17)", () => {
  it("is $PANELATOR_HIL_NET, and the home default is refused under the test runner", () => {
    expect(netFilePath({ PANELATOR_HIL_NET: "/x" })).toBe("/x");
    expect(() => netFilePath({ HOME: "/home/u" })).toThrow(/PANELATOR_HIL_NET/);
  });

  it("is read when its modes and keys are right, an open network too", () => {
    expect(readNetFile(netFile())).toEqual(NET);
    expect(readNetFile(netFile({ ...NET, psk: "" })).psk).toBe("");
  });

  it.each([
    ["readable by the group", NET, { file: 0o640, dir: 0o700 }, "may be read"],
    ["readable by others", NET, { file: 0o604, dir: 0o700 }, "may be read"],
    ["in a directory others may enter", NET, { file: 0o600, dir: 0o701 }, "may be entered"],
    ["not JSON", `{"psk": ${NET.psk}`, undefined, "is not JSON"],
    ["not an object", "[]", undefined, "not a JSON object"],
    ["with another key", { ...NET, extra: 1 }, undefined, "a key other than"],
    ["without a key", { ssid: NET.ssid, psk: NET.psk, host: NET.host }, undefined, "key port is missing"],
    ["with an empty ssid", { ...NET, ssid: "" }, undefined, "key ssid"],
    ["with a long ssid", { ...NET, ssid: "s".repeat(33) }, undefined, "key ssid"],
    ["with a short psk", { ...NET, psk: "1234567" }, undefined, "key psk"],
    ["with a long psk", { ...NET, psk: "p".repeat(64) }, undefined, "key psk"],
    ["with a host name", { ...NET, host: "rig.local" }, undefined, "key host"],
    ["with an impossible address", { ...NET, host: "1.2.3.256" }, undefined, "key host"],
    ["with a text port", { ...NET, port: "8443" }, undefined, "key port"],
    ["with port 0", { ...NET, port: 0 }, undefined, "key port"],
    ["with port 65536", { ...NET, port: 65536 }, undefined, "key port"],
  ])("is refused when %s, naming the path and no value", (_name, content, modes, message) => {
    const path = netFile(content, modes);
    let error = "";
    try {
      readNetFile(path);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toContain(message);
    expect(error).toContain(path);
    for (const value of [NET.ssid, NET.psk, NET.host]) expect(error).not.toContain(value);
  });

  it("is refused when missing", () => {
    expect(() => readNetFile("/nonexistent/rig-net.json")).toThrow("is missing");
  });

  it("gives what to redact even when refused, and the redactor covers a host the board names", () => {
    const secrets = secretsOf(netFile(NET, { file: 0o644, dir: 0o755 }));
    const redact = redactor(secrets, netLine("10.1.2.3"));
    expect(redact(`${NET.ssid} ${NET.psk} ${NET.host}:8443 10.1.2.3`)).toBe("<ssid> <psk> <host>:8443 <host>");
    expect(secretsOf("/nonexistent")).toEqual({ ssid: [], host: [], psk: [] });
  });

  it("writes a CSV of namespace net, quoted", () => {
    expect(netCsv({ ssid: 'a,"b"', pass: "", url: "wss://h/x" }, "ca.pem")).toBe(
      'key,type,encoding,value\nnet,namespace,,\nssid,data,string,"a,""b"""\npass,data,string,""\nurl,data,string,"wss://h/x"\nca,file,string,ca.pem\n',
    );
  });
});

describe("the partition table (AC-17)", () => {
  const single = LARGE_TABLE.replace("00701700", "00001000"); // the default table: a 1 MB factory app

  it.each([["large", LARGE_TABLE, 0x177000], ["default", single, 0x100000]])("reads the stock %s single-app table", (_name, hex, app) => {
    const bytes = Buffer.from(hex, "hex");
    expect(parsePartitionTable(bytes).map((p) => [p.label, p.offset, p.size])).toEqual([
      ["nvs", 0x9000, 0x6000], ["phy_init", 0xf000, 0x1000], ["factory", 0x10000, app],
    ]);
    expect(nvsPartition(bytes)).toMatchObject({ offset: 0x9000, size: 0x6000 });
  });

  it("refuses what is no table, or one without nvs", () => {
    expect(() => parsePartitionTable(Buffer.alloc(32))).toThrow("no entry");
    expect(() => nvsPartition(Buffer.alloc(64, 0xff))).toThrow("no nvs partition");
  });
});

const input = (buildDir = makeBuild()) => ({ kind: "pr" as const, sha: SHA, runId: 9, buildDir });
const noValues = (text: string) => {
  for (const value of [NET.ssid, NET.psk, NET.host]) expect(text).not.toContain(value);
};

describe("a flashing run with the network (AC-16, AC-17)", () => {
  it("flashes the NVS image with the image under test, deletes it, stops the stubs and publishes no value", async () => {
    const r = rig([bootLines(SHA), [banner(SHA)]], { lastGood: "c".repeat(40) });
    const result = await runHil(input(), r.deps);
    expect(result.outcome).toBe("pass");
    // Generated once, for the flash; the writes in the middle of the run (spec 235 AC-19, spec 280 AC-6) write the same
    // bytes again and start no generator while the serial reader runs. Each file is removed after its write.
    expect(r.nvs.calls).toHaveLength(1);
    expect(r.flasher.writtenBytes).toEqual(r.flasher.written.map(() => "nvs"));
    expect(r.flasher.written.length).toBeGreaterThanOrEqual(3);
    const call = r.nvs.calls[0]!;
    expect(call).toMatchObject({ csv: "net.csv", bin: "net.bin", size: 0x6000 });
    expect(call.text).toContain(`pass,data,string,"${NET.psk}"`);
    expect(call.text).toContain(`url,data,string,"wss://${NET.host}:8443/relay-stub"`);
    expect(call.ca).toContain("fake");
    // The image under test with the NVS image; the flash back of the last-good image without one.
    expect(r.flasher.extras).toEqual([{ offset: 0x9000, file: join(call.dir, "net.bin") }, undefined]);
    expect(existsSync(call.dir)).toBe(false);
    expect(r.relay.certs).toEqual([join(call.dir, "certs"), join(call.dir, "impostor")]);
    expect(r.relay.stoppedAll).toBeGreaterThanOrEqual(1);
    // Every image write follows a stopAll with no start between (spec 484 AC-5 c).
    const order = r.flasher.order;
    const writes = order.flatMap((e, i) => (e === "write" ? [i] : []));
    expect(writes.some((w) => order.slice(0, w).includes("start"))).toBe(true);
    for (const w of writes) {
      const stop = order.lastIndexOf("stopAll", w);
      expect(stop, `no stopAll before the write at ${w}`).toBeGreaterThanOrEqual(0);
      expect(order.slice(stop, w)).not.toContain("start");
    }
    noValues(JSON.stringify(r.written));
    // The log is the tail of the console, which the provisioning tests now fill past the net line: the next test reads the redaction.
    expect(result.log).not.toContain(NET.host);
  });

  it("redacts the values in messages and quoted events", async () => {
    const r = rig([[...bootLines(SHA).slice(0, -networkLines(SHA).length), netLine(), `I (1) wifi: ${NET.ssid}`]]);
    const clean = rig([bootLines(SHA)]);
    clean.relay.stats = { received: 0, received_bytes: 0, malformed: 0, peer: NET.host };
    for (const res of [await runHil(input(), r.deps), await runHil(input(), clean.deps)]) {
      expect(res.outcome).toBe("fail");
      noValues(JSON.stringify(res));
    }
  });

  it.each([
    ["missing", "/nonexistent/rig-net.json", "is missing"],
    ["refused", netFile(NET, { file: 0o644, dir: 0o700 }), "may be read"],
  ])("writes no NVS when the file is %s, and wifi-join fails with the reason", async (_name, path, message) => {
    const r = rig([bootLines(SHA)]);
    r.deps.network!.env.PANELATOR_HIL_NET = path;
    const result = await runHil(input(), r.deps);
    expect(result.outcome).toBe("fail");
    expect(result.tests.find((t) => t.name === "wifi-join")).toMatchObject(failing(message));
    expect(r.flasher.extras).toEqual([undefined]);
    expect(r.nvs.calls).toEqual([]);
    noValues(JSON.stringify(result));
  });

  it("writes a CA of 3999 bytes, the most an NVS string holds", async () => {
    const r = rig([bootLines(SHA)]);
    r.relay.ca = "A".repeat(3999);
    await runHil(input(), r.deps);
    expect(r.nvs.calls[0]!.ca).toHaveLength(3999);
  });

  it("writes no NVS for a CA over 3999 bytes, and wifi-join names its size", async () => {
    const r = rig([bootLines(SHA)]);
    r.relay.ca = "A".repeat(4000);
    const result = await runHil(input(), r.deps);
    expect(result.tests.find((t) => t.name === "wifi-join")).toMatchObject(failing("ca.pem is 4000 bytes"));
    expect(r.nvs.calls).toEqual([]);
    expect(r.flasher.extras).toEqual([undefined]);
    noValues(JSON.stringify(result));
  });

  it("writes no NVS when the generator fails, and does not pass its output on", async () => {
    const r = rig([bootLines(SHA)]);
    r.nvs.ok = false;
    const result = await runHil(input(), r.deps);
    expect(result.tests.find((t) => t.name === "wifi-join")).toMatchObject(failing("generator failed"));
    expect(existsSync(r.nvs.calls[0]!.dir)).toBe(false);
    noValues(JSON.stringify(result));
  });

  it.each([
    ["the flash fails", (r: ReturnType<typeof rig>) => { r.flasher.flashes = [false]; }],
    ["the flasher throws", (r: ReturnType<typeof rig>) => { r.flasher.throwOnFlash = true; }],
    ["the serial port fails", (r: ReturnType<typeof rig>) => { const real = r.deps.serial; r.deps.serial = { open: async (port, o) => { if (!o.reset) return real.open(port, o); throw new Error("busy"); } }; }],
  ])("removes the run's directory and stops the stubs when %s", async (_name, break_) => {
    const r = rig([bootLines(SHA)]);
    break_(r);
    await runHil(input(), r.deps);
    expect(existsSync(r.nvs.calls[0]!.dir)).toBe(false);
  });

  it("reads the file only to redact on a soak run, writing nothing", async () => {
    const r = rig([], { passive: [[netStatus(SHA, 5), `E (9) transport_ws: Error connecting to host ${NET.host}:8443`]] });
    const result = await runHil({ kind: "soak", sha: SHA, runId: 9, buildDir: null }, r.deps);
    expect(result.outcome).toBe("pass");
    expect(r.flasher.calls).toEqual([]);
    expect(r.nvs.calls).toEqual([]);
    noValues(JSON.stringify(result));
  });
});

describe("the commands (AC-16, AC-17)", () => {
  it("flash the extra image in the same esptool call, and generate with no network or value in an argument", () => {
    const dir = makeBuild();
    const args = flashArgs("img", "/dev/ttyUSB0", dir, readFlasherArgs(dir), { offset: 0x9000, file: "/run/x/net.bin" });
    expect(args).toContain("/run/x:/extra:ro");
    expect(args.slice(-2)).toEqual(["0x9000", "/extra/net.bin"]);
    expect(writeImageArgs("img", "/dev/ttyUSB0", { offset: 0x9000, file: "/run/x/net.bin" }).slice(-3)).toEqual(["write_flash", "0x9000", "/extra/net.bin"]);
    const nvs = nvsArgs("img", "/run/x", "net.csv", "net.bin", 0x6000, "1:2");
    expect(nvs.slice(0, 6)).toEqual(["run", "--rm", "--network", "none", "--user", "1:2"]);
    expect(nvs.slice(-6)).toEqual(["-m", "esp_idf_nvs_partition_gen", "generate", "net.csv", "net.bin", "0x6000"]);
  });

  it("runs the NVS generator once more when its container fails, and no more than twice", async () => {
    const codes = [1, 0];
    const calls: number[] = [];
    const again = dockerNvs("img", async () => (calls.push(1), { code: codes.shift() ?? 1, output: "" }), "1:2");
    expect(await again.generate("/d", "net.csv", "net.bin", 0x6000)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    calls.length = 0;
    const never = dockerNvs("img", async () => (calls.push(1), { code: 1, output: "" }), "1:2");
    expect(await never.generate("/d", "net.csv", "net.bin", 0x6000)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(2);
  });

  it("start the stub on the rig's address", () => {
    expect(genCertArgs("/c", NET.host)).toEqual(["gen-cert", "--out", "/c", "--san", NET.host]);
    expect(serveArgs({ certDir: "/c", host: "10.0.0.1", port: 8443, downRate: 20, downSize: 1024 })).toEqual([
      "serve", "--listen", "10.0.0.1:8443", "--tls-cert", "/c/server.pem", "--tls-key", "/c/server.key", "--down-rate", "20", "--down-size", "1024",
    ]);
  });

  it("net-config writes the file's network with the URL and CA given onto the board", async () => {
    const flasher = new FakeFlasher();
    const nvs = new FakeNvs();
    const build = makeBuild();
    const out: string[] = [];
    const deps = {
      env: { PANELATOR_HIL_NET: netFile(), PANELATOR_HIL_CACHE: mkdtempSync(join(tmpdir(), "hil-cache-")) },
      fetch,
      hardware: { flasher, serial: new FakeSerial(new FakeClock(), []) },
      clock: new FakeClock(),
      nvs,
      out: (l: string) => out.push(l),
      listPorts: () => ["usb-1a86_USB_Serial-if00-port0"],
      portExists: () => true,
    };
    const ca = netFile("-----BEGIN X-----\nca\n-----END X-----\n");
    expect(await main(["net-config", "--", "--url", "wss://dev:1/x", "--ca", ca, "--build-dir", build], deps)).toBe(0);
    expect(flasher.written).toHaveLength(1);
    expect(flasher.written[0]!.offset).toBe(0x9000);
    expect(nvs.calls[0]!.text).toContain('url,data,string,"wss://dev:1/x"');
    expect(existsSync(nvs.calls[0]!.dir)).toBe(false);
    noValues(out.join("\n"));
    expect(await main(["net-config", "--url", "wss://dev/x"], deps)).toBe(2);
  });
});

describe("a degraded link (spec 276 AC-4, AC-5, AC-9)", () => {
  const BASE = new FakeClock().t;
  /** A probe on the fake clock: one byte sent a millisecond; `f` gives what is retransmitted and the rtt, or null for no connection. */
  const probeOf = (f: (ms: number, clock: FakeClock) => { retrans?: number; rtt?: number } | null) => (clock: FakeClock): LinkProbe => async () => {
    const ms = clock.t - BASE;
    const r = f(ms, clock);
    return r ? { rtt_ms: r.rtt ?? 5, bytes_sent: ms, bytes_retrans: Math.round(r.retrans ?? 0) } : null;
  };
  const slow = probeOf((ms) => ({ retrans: ms * 0.1 }));
  const clean = probeOf(() => ({}));
  const withLink = (link: number): BoardConfig => ({ ...config, timeouts_s: { ...config.timeouts_s, link } });
  // A status line by the absolute counts: window i of `rates` rose by that much (rx, tx) from the one before.
  const stat = (up: number, rx: number, tx: number, extra: { rx_malformed?: number } = {}) => netStatus(SHA, up, { rx, tx, ...extra });
  const tr = (...lines: string[]) => ({ traffic: lines });
  // s1 is skipped, s2 starts the first window; every window of five seconds rises by 100 rx and 25 tx when healthy.
  const s1 = stat(20, 400, 100);
  const s2 = stat(25, 500, 125);
  const slowWindow = (up: number, rx: number, tx: number) => [gap(1000), stat(up, rx, tx)];
  const ok = (o: Record<string, TestOutcome>) => o["relay-traffic"]!;

  it("passes over a rate fault in a degraded span and judges the next window", async () => {
    // s2 to s3 rose by 66 rx and 13 tx; s3 to s4 by 100 and 25.
    const lines = boot(tr(s1, s2, ...slowWindow(30, 566, 138), ...slowWindow(35, 666, 163)));
    expect(ok(await run(lines, new FakeRelay(), {}, suite, { probe: slow }))).toEqual({ status: "pass" });
  });

  it("fails as today, with no cause, when no sample was taken in the span", async () => {
    const lines = boot(tr(s1, s2, ...slowWindow(30, 566, 138), ...slowWindow(35, 666, 163)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: probeOf(() => null) }));
    expect(out).toMatchObject(failing("rx rose by 66, at least 72; tx rose by 13, at least 18"));
    expect(out).not.toHaveProperty("cause");
    const none = ok(await run(lines));
    expect(none).toMatchObject(failing("rx rose by 66"));
    expect(none).not.toHaveProperty("cause");
  });

  it("fails as today when the span is not degraded", async () => {
    const lines = boot(tr(s1, s2, ...slowWindow(30, 566, 138), ...slowWindow(35, 666, 163)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: clean }));
    expect(out).toMatchObject(failing("rx rose by 66"));
    expect(out).not.toHaveProperty("cause");
  });

  it("fails with no cause for a fault that is not a rate fault, in a degraded span", async () => {
    const lines = boot(tr(s1, s2, gap(1000), stat(30, 566, 138, { rx_malformed: 1 }), ...slowWindow(35, 666, 163)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: slow }));
    expect(out).toMatchObject(failing("rx_malformed rose by 1"));
    expect(out).not.toHaveProperty("cause");
  });

  it.each([
    ["alone", 600, 150],
    ["beside rate faults", 566, 138],
  ])("fails with no cause when a read held the loop, %s, in a degraded span", async (_name, rx, tx) => {
    const lines = boot(tr(s1, s2, gap(1000), netStatus(SHA, 30, { rx, tx, relay_read_us_max: 250_000 }), ...slowWindow(35, 700, 180)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: slow }));
    expect(out).toMatchObject(failing("a read held the relay task for 250000 us"));
    expect(out).not.toHaveProperty("cause");
  });

  it("fails with cause link when every window was passed over for timeouts_s.link seconds", async () => {
    const lines = boot(tr(s1, s2, ...slowWindow(30, 566, 138), ...slowWindow(35, 632, 151), ...slowWindow(40, 698, 164), ...slowWindow(45, 764, 177), ...slowWindow(50, 830, 190)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: slow, cfg: withLink(2) }));
    expect(out).toMatchObject({ status: "fail", cause: "link", message: expect.stringMatching(/^link degraded: rx rose by 66, at least 72; tx rose by 13, at least 18: panelator status .*\| panelator status .*; link: \d+ samples, bytes_sent rose by \d+, bytes_retrans by \d+, rtt_ms at most 5/) });
  });

  it("does not pass over more than the bound allows", async () => {
    const lines = boot(tr(s1, s2, ...slowWindow(30, 566, 138), ...slowWindow(35, 632, 151), ...slowWindow(40, 698, 164)));
    const out = ok(await run(lines, new FakeRelay(), {}, suite, { probe: slow, cfg: withLink(100) }));
    // Two windows passed over, then no status line is left: the test fails as it does today, with no cause.
    expect(out).toMatchObject({ status: "fail" });
    expect(out).not.toHaveProperty("cause");
  });

  describe("relay-reconnect", () => {
    const reconnect = (o: Record<string, TestOutcome>) => o["relay-reconnect"]!;
    // A probe that counts from its first call (the link's first sample), and the SIGTERM's time on the same count.
    const fromFirst = (retrans: (ms: number) => number) => {
      const t = { first: undefined as number | undefined, at: [] as number[] };
      const probe = (clock: FakeClock): LinkProbe => async () => {
        t.first ??= clock.t;
        const ms = clock.t - t.first;
        return { rtt_ms: 5, bytes_sent: ms, bytes_retrans: Math.round(retrans(ms)) };
      };
      const sigterm = (relay: FakeRelay, clock: FakeClock) => {
        relay.onSignal = (s, stub) => {
          if (s === "SIGTERM" && stub === relay.stubs[1]) t.at.push(clock.t - (t.first ?? clock.t));
        };
      };
      return { t, probe, sigterm };
    };

    // Time passes between the status lines, so that the harness takes samples.
    const spaced = { traffic: [gap(2000), netStatus(SHA, 20), gap(1000), netStatus(SHA, 25), gap(1000), netStatus(SHA, 30), gap(1000)] };

    it.each([0, 13, 100])("waits for a settled link before the SIGTERM (%i filler lines)", async (n) => {
      const clock = new FakeClock();
      const relay = new FakeRelay();
      // The link retransmits until D after its first sample and is quiet after; the close comes after a silence.
      const D = 15_000;
      const { t, probe, sigterm } = fromFirst((ms) => Math.min(ms, D) * 0.1);
      sigterm(relay, clock);
      const lines = lengthened(boot({ ...spaced, close: [gap(22_000), closed()] }), n);
      const outcomes = await run(lines, relay, {}, suite, { probe, clock, cfg: withLink(40) });
      expect(reconnect(outcomes)).toMatchObject({ status: "pass" });
      expect(t.at[0]).toBeGreaterThanOrEqual(D + 3000);
      expect(t.at[0]).toBeLessThan(D + 6000);
    });

    it.each([0, 13, 100])("sends the SIGTERM when the bound is reached, settled or not (%i filler lines)", async (n) => {
      const clock = new FakeClock();
      const relay = new FakeRelay();
      const { t, probe, sigterm } = fromFirst((ms) => ms * 0.1);
      sigterm(relay, clock);
      const lines = lengthened(boot({ ...spaced, close: [gap(10_000), closed()] }), n);
      const outcomes = await run(lines, relay, {}, suite, { probe, clock, cfg: withLink(4) });
      expect(reconnect(outcomes)).toMatchObject({ status: "pass" });
      // The traffic ends about 4 s after the first sample; the wait lasts the 4 s of the bound.
      expect(t.at[0]).toBeGreaterThanOrEqual(7000);
      expect(t.at[0]).toBeLessThan(10_000);
    });

    it("fails with cause link when no announced close came on a degraded link", async () => {
      const relay = new FakeRelay();
      // The probe gives null from the SIGTERM on, as ss does once the connection is closed.
      const probe = (clock: FakeClock): LinkProbe => async () => {
        if (relay.stubs[1]?.signals.length) return null;
        const ms = clock.t - BASE;
        return { rtt_ms: 5, bytes_sent: ms, bytes_retrans: Math.round(ms * 0.1) };
      };
      const lines = boot({ ...spaced, close: [gap(3000)] });
      const out = reconnect(await run(lines, relay, {}, suite, { probe, cfg: withLink(4) }));
      expect(out).toMatchObject({ status: "fail", cause: "link", message: expect.stringMatching(/^link degraded: no relay state=closed reason=peer_closed code=1001 line within 10 s; link: \d+ samples/) });
    });

    it("fails as today when the link was not degraded or nothing was sampled", async () => {
      for (const probe of [clean, probeOf(() => null)]) {
        const relay = new FakeRelay();
        const lines = boot({ ...spaced, close: [gap(3000)] });
        const out = reconnect(await run(lines, relay, {}, suite, { probe }));
        expect(out).toMatchObject({ status: "fail", message: expect.stringMatching(/^no relay state=closed reason=peer_closed code=1001 line within 10 s/) });
        expect(out).not.toHaveProperty("cause");
      }
    });
  });
});

describe("the evidence file's redaction (spec 478 AC-4)", () => {
  const run = (r: ReturnType<typeof rig>) => runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);

  it("finds a host in the console's dropped middle and protects it in the result and in every evidence section", async () => {
    const OTHER = "10.9.8.7";
    const noise = longConsole("noise", 300);
    noise.splice(150, 0, netLine(OTHER));
    noise.push(`panelator note peer ${OTHER}`, "END-MARK");
    const r = rig([[...noise, ...bootLines(SHA)]]);
    r.deps.tests = [{ name: "first", async run(b) {
      await b.waitForLine(/END-MARK/, 600_000);
      await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 });
      r.relay.stubs[0]!.add({ event: "note", peer: `${OTHER}:5000` });
      return { status: "pass" };
    } }];
    const res = await run(r);
    expect(res.log).not.toContain("net config=ok host=" + OTHER);
    const text = r.evidence[0]!;
    for (const bad of [OTHER, NET.host, NET.ssid, NET.psk]) {
      expect(JSON.stringify(res)).not.toContain(bad);
      expect(text).not.toContain(bad);
    }
    expect(text).toContain("panelator note peer <host>");
    expect(text).toContain('"peer":"<host>:5000"');
  });

  it("scrubs stub events with JSON escapes, keeps the diagnostic fields, and leaves the raw events and lines alone", async () => {
    const SECRET = 'q"uo\\te';
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "first", async run(b) {
      await b.waitForLine(/panelator boot /, 1000);
      b.registerSecret(SECRET);
      await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 });
      r.relay.stubs[0]!.add({ event: "time", conn: 1, unix_ms: 1700000000123, timezone: "Asia/Kolkata", rule: "IST-5:30", received: 7, malformed: 0, text: `${NET.host} ${NET.psk} ${SECRET} aa:bb:cc:dd:ee:ff` });
      return { status: "pass" };
    } }];
    await run(r);
    const text = r.evidence[0]!;
    for (const bad of [NET.host, NET.psk, NET.ssid, SECRET, JSON.stringify(SECRET).slice(1, -1), "aa:bb:cc:dd:ee:ff"]) expect(text).not.toContain(bad);
    expect(text).toContain('"unix_ms":1700000000123');
    expect(text).toContain('"timezone":"Asia/Kolkata"');
    expect(text).toContain('"rule":"IST-5:30"');
    expect(text).toContain('"received":7');
    const raw = r.relay.stubs[0]!.events().find((e) => e.event === "time");
    expect(raw?.text).toContain(NET.host);
    expect(raw?.text).toContain(SECRET);
  });
});
