// The relay client's part of the harness (spec 182 AC-13 to AC-17), on the fake serial source, rig and network file.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { main } from "../src/cli.ts";
import { flashArgs, nvsArgs, writeImageArgs } from "../src/docker.ts";
import { readFlasherArgs } from "../src/flasher-args.ts";
import { parseNet, parseRelay, parseStatus, parseTasks, parseWifi } from "../src/lines.ts";
import { netCsv, netFilePath, readNetFile, redactor, secretsOf } from "../src/net-config.ts";
import { nvsPartition, parsePartitionTable } from "../src/partition-table.ts";
import { genCertArgs, serveArgs } from "../src/relay-stub.ts";
import { runHil } from "../src/run.ts";
import { isBeforeRead, readCount, writeCount, type Count } from "../src/soak-count.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import {
  banner, bootLines, certRetry, closed, config, connected, FakeClock, FakeFlasher, FakeNvs, FakeRelay, FakeSerial, gap, LARGE_TABLE,
  makeBuild, NET, netFile, netLine, netStatus, network, networkLines, rig, SHA, status, tasksLine, widgetStatus, wifiUp,
} from "./fakes.ts";

const NAMES = ["wifi-join", "net-cores", "relay-connect", "relay-traffic", "relay-reconnect"];
const boot = (over: Partial<ReturnType<typeof network>> = {}) => [
  ...bootLines(SHA).slice(0, -networkLines(SHA).length),
  ...networkLines(SHA, over),
];

/** The whole suite on a scripted serial line, with a fake rig; the outcomes by test name. */
async function run(lines: string[], relay = new FakeRelay(), over: Partial<BoardRelay> = {}, tests = suite) {
  const clock = new FakeClock();
  const session = await new FakeSerial(clock, [lines]).open("p", { reset: true });
  const board = new LiveBoard(session, clock, new Log(), SHA, config);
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
    expect(suite.map((t) => t.name).slice(-18, -11)).toEqual(["runtime-steady", ...NAMES, "spike-load"]);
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
  it("is $PANELATOR_HIL_NET, or rig-net.json under the user's configuration", () => {
    expect(netFilePath({ PANELATOR_HIL_NET: "/x" })).toBe("/x");
    expect(netFilePath({ HOME: "/home/u" })).toBe("/home/u/.config/panelator-hil/rig-net.json");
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
    // The image for the flash, and the two the provisioning tests write in the middle of the run (spec 235 AC-19).
    expect(r.nvs.calls).toHaveLength(3);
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
    ["the serial port fails", (r: ReturnType<typeof rig>) => { const before = r.deps.serial; r.deps.serial = { open: async (p, o) => { if (isBeforeRead(o)) return before.open(p, o); throw new Error("busy"); } }; }],
  ])("removes the run's directory and stops the stubs when %s", async (_name, break_) => {
    const r = rig([bootLines(SHA)]);
    break_(r);
    await runHil(input(), r.deps);
    expect(existsSync(r.nvs.calls[0]!.dir)).toBe(false);
  });

  it("reads the file only to redact on a soak run, writing nothing", async () => {
    const r = rig([[netStatus(SHA, 5), `E (9) transport_ws: Error connecting to host ${NET.host}:8443`]]);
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
      // A cache of its own: the default is the rig's ~/.cache/panelator-hil, whose carried count the command reads and writes.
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

  describe("net-config with a carried count (spec 255 AC-3)", () => {
    const st = (sha: string, resets: number) => status(sha).replace("resets=0", `resets=${resets}`);
    async function run(before: string[][], count: Count | null) {
      const cache = mkdtempSync(join(tmpdir(), "hil-cache-"));
      if (count) writeCount(cache, count);
      const flasher = new FakeFlasher();
      const serial = new FakeSerial(new FakeClock(), []);
      serial.beforeReads = before;
      const out: string[] = [];
      const deps = {
        env: { PANELATOR_HIL_NET: netFile(), PANELATOR_HIL_CACHE: cache }, fetch, hardware: { flasher, serial }, clock: new FakeClock(), nvs: new FakeNvs(),
        out: (l: string) => out.push(l), listPorts: () => ["usb-1a86_USB_Serial-if00-port0"], portExists: () => true, isAlive: () => true,
      };
      const ca = netFile("-----BEGIN X-----\nca\n-----END X-----\n");
      const code = await main(["net-config", "--url", "wss://dev:1/x", "--ca", ca, "--build-dir", makeBuild()], deps);
      return { code, cache, flasher, serial, out };
    }
    it("takes no lock and reads nothing without a carried count", async () => {
      const r = await run([], null);
      expect(r.code).toBe(0);
      expect(r.serial.opens).toEqual([]);
    });
    it("reads first and keeps the count open with seen 0 for a matching line", async () => {
      const r = await run([[st(SHA, 2)]], { sha: SHA, carried: 1, seen: 0, open: true });
      expect(r.code).toBe(0);
      expect(r.serial.opens).toEqual([{ port: expect.any(String), options: { reset: false, beforeFlash: true } }]);
      expect(readCount(r.cache).count).toEqual({ sha: SHA, carried: 3, seen: 0, open: true });
      expect(existsSync(join(r.cache, "board.lock"))).toBe(false);
    });
    it("closes the count at -1 for no line", async () => {
      const r = await run([[]], { sha: SHA, carried: 1, seen: 0, open: true });
      expect(readCount(r.cache).count).toEqual({ sha: SHA, carried: -1, seen: 0, open: false });
    });
  });
});
