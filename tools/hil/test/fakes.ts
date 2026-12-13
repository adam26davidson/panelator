import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type { ExtraImage, Flasher, ToolResult } from "../src/flasher.ts";
import type { NvsGenerator } from "../src/net-config.ts";
import type { RelayRig, Stub, StubEvent, StubOptions, StubSignal } from "../src/relay-stub.ts";
import { storeLastGood } from "../src/last-good.ts";
import type { Clock } from "../src/lock.ts";
import { schemaErrors, type HilResult } from "../src/result.ts";
import type { RunDeps } from "../src/run.ts";
import type { Serial, SerialOptions, SerialSession } from "../src/serial.ts";
import { goldenHashes } from "../src/suite/golden-frames.ts";
import { hostClock, notAfterMs } from "../src/suite/time.ts";

// The time tests compare the board's clock with the host's: the tests fix the host's time at HOST_MS.
export const HOST_MS = 1_900_000_000_000;
hostClock.now = () => HOST_MS;
export const SHA = "a".repeat(40);
export const MAIN_SHA = "b".repeat(40);
export const config = loadConfig();

export class FakeClock implements Clock {
  t = 1_000_000;
  now = () => this.t;
  sleep = async (ms: number) => {
    this.t += ms;
  };
}

export const banner = (sha: string, o = { flash: 16, psram: 8 }) =>
  `panelator boot sha=${sha} idf=v5.5.6 flash_mb=${o.flash} psram_mb=${o.psram} reset=ext`;
export const status = (sha: string, up = 5, over: { frames?: number; late?: number; fps?: string; frame_us_max?: number } = {}) => {
  const f = { frames: up * 60, late: 0, fps: "60.00", frame_us_max: 2000, ...over };
  return `panelator status sha=${sha} uptime_s=${up} resets=0 free_heap=200000 free_psram=8000000 frames=${f.frames} late=${f.late} fps=${f.fps} frame_us_max=${f.frame_us_max}`;
};
export const panelLine = (over: Record<string, string | number> = {}) => {
  const fields = {
    board: "devkit_carrier_a1", w: 128, h: 64, chain: 1, scan: 32, driver: "fm6126a", clk_hz: 8000000, depth: 8,
    refresh_hz: 84, brightness: 15, content_hz: 60, render_core: 1, net_core: 0, ...over,
  };
  return `panelator panel ${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(" ")}`;
};
/** A status line with the widget runtime's fields (spec 128 AC-18). */
export const widgetStatus = (sha: string, up = 5, over: Parameters<typeof status>[2] & { overruns?: number; stopped?: number } = {}) =>
  `${status(sha, up, over)} frame_us_avg=9000 widgets_us_max=2000 compose_us_max=3000 overruns=${over.overruns ?? 0} stopped=${over.stopped ?? 0}`;
export const runtimeLine = (over: { mode?: string; placements?: number } = {}) =>
  `panelator runtime wamr=2.4.6 mode=${over.mode ?? "interp"} mem=psram budget_us=${config.expected.runtime.budget_us} placements=${over.placements ?? 3}`;
export const placementLine = (i: number, state = "running", detail = "ok") =>
  `panelator placement scene=spike i=${i} module=m x=0 y=0 w=4 h=4 z=${i} opacity=255 hz=1 state=${state} detail=${detail}`;
export const frameLines = () =>
  [...goldenHashes(config.expected.runtime.scenes)].map(([key, sha256]) => `panelator frame ${key} sha256=${sha256}`);
export const conformanceLine = (errors = 0) => `panelator conformance scenes=8 frames=40 errors=${errors} ms=900`;
export const budgetLine = (ended = config.expected.runtime.budget_us + 200, result = "overrun", budget = config.expected.runtime.budget_us) =>
  `panelator budget budget_us=${budget} ended_us=${ended} result=${result}`;
/** What the runtime prints between the panel line and the content loop. */
export const storageLine = "panelator storage state=mounted total=4063232 used=20480";
export const screenNone = "panelator screen source=boot state=none";
export const runtimeLines = (mode = "interp") => [
  runtimeLine({ mode }), placementLine(0), placementLine(1), placementLine(2), ...frameLines(), conformanceLine(), screenNone, budgetLine(),
];
/** A healthy boot: the banner, the first status line, the panel line, the runtime's lines and three status lines. */
export const bootLines = (sha: string, mode = "interp") => [
  "ESP-ROM:esp32s3-20210327", banner(sha), `panelator identity state=created key=${KEY}`, status(sha), panelLine(), storageLine, ...runtimeLines(mode),
  widgetStatus(sha, 5), widgetStatus(sha, 10), widgetStatus(sha, 15),
  ...networkLines(sha),
];

// The rig's network of the tests: none of the three values may reach anything the harness publishes.
export const NET = { ssid: "rig-wifi-name", psk: "rig-passphrase", host: "192.168.7.20", port: 8443 };

/** The large single-app table's first entries, as ESP-IDF 5.5.6 builds it (nvs, phy_init, factory, MD5). */
export const LARGE_TABLE = "aa50010200900000006000006e76730000000000000000000000000000000000aa50010100f00000001000007068795f696e6974000000000000000000000000aa5000000000010000701700666163746f727900000000000000000000000000ebebffffffffffffffffffffffffffff0423598fe5287e6762f955efc9f5f382ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

export interface NetStatus {
  net?: string;
  connects?: number;
  rx?: number;
  rx_bytes?: number;
  rx_malformed?: number;
  tx?: number;
  frames?: number;
  late?: number;
  fps?: string;
  resets?: number;
  screen?: string;
  pushes?: number;
  push_refused?: number;
  setup?: string;
}
export const netStatus = (sha: string, up: number, o: NetStatus = {}) => {
  const rx = o.rx ?? up * 20;
  return `${widgetStatus(sha, up, { ...(o.frames === undefined ? {} : { frames: o.frames }), late: o.late ?? 0, fps: o.fps ?? "60.00" }).replace("resets=0", `resets=${o.resets ?? 0}`)} net=${o.net ?? "up"} connects=${o.connects ?? 1} rx=${rx} rx_bytes=${o.rx_bytes ?? rx * 1027} rx_malformed=${o.rx_malformed ?? 0} tx=${o.tx ?? up * 5} tx_bytes=${(o.tx ?? up * 5) * 66} tx_skipped=0 screen=${o.screen ?? "live"} pushes=${o.pushes ?? 0} push_refused=${o.push_refused ?? 0} rx_unknown=0${o.setup === undefined ? "" : ` setup=${o.setup} msg_refused=0`}`;
};
export const netLine = (host = NET.host) => `panelator net config=ok host=${host} port=${NET.port} path=/relay-stub up_rate=5 up_size=64 max_down=16384`;
export const wifiUp = "panelator wifi state=up ip=192.168.7.31 rssi=-51";
export const tasksLine = (core1 = "render,IDLE1,ipc1", any = "") => `panelator tasks core1=${core1} any=${any}`;
export const certRetry = "panelator relay state=retry attempt=4 error=cert in_ms=5000";
export const connected = "panelator relay state=connected attempt=5 ms=800";
export const closed = (reason = "peer_closed", code = 1001) => `panelator relay state=closed reason=${reason} code=${code} after_s=40`;
/** A silence on the serial line, in milliseconds. */
export const gap = (ms: number) => `gap:${ms}`;

/** A calls line (spec 191 AC-3). */
export const callsLine = (i: number, o: { hz?: number; calls?: number; us_avg?: number; us_max?: number; overruns?: number; module?: string } = {}) =>
  `panelator calls i=${i} module=${o.module ?? `m${i}`} hz=${o.hz ?? 1} calls=${o.calls ?? 0} us_avg=${o.us_avg ?? 300} us_max=${o.us_max ?? 900} overruns=${o.overruns ?? 0}`;
/** A status line of the window of spike-load with its three calls lines. */
export const spikeSample = (sha: string, up: number, o: NetStatus & { calls?: number } = {}) => [
  netStatus(sha, up, o),
  ...[0, 1, 2].map((i) => callsLine(i, { calls: o.calls ?? up })),
];
/** The window of spike-load: 120 s of status lines after the reconnect test. */
export const spikeWindow = (sha: string, from = 55) => Array.from({ length: 25 }, (_, k) => spikeSample(sha, from + 5 * k)).flat();

export const HELLO_BYTES = 80;
export const SCREEN_BYTES = 190;
export const SCREEN_SHA = "5".repeat(64);
const screenSample = (sha: string, up: number, calls: number, o: NetStatus = {}) => [
  netStatus(sha, up, { screen: "config", pushes: 1, ...o }),
  callsLine(0, { module: "clock", hz: 1, calls }),
];
const screenPlacement = "panelator placement scene=screen i=0 module=clock x=0 y=0 w=64 h=32 z=0 opacity=255 hz=1 state=running detail=ok";
const appliedLine = (source = "push") => `panelator screen source=${source} state=applied placements=1 bytes=${SCREEN_BYTES} sha256=${SCREEN_SHA} stored=1`;

/** What a healthy board prints during the five screen tests, and then after the reset of the last (spec 224 AC-19). */
export const screens = (sha: string) => ({
  hello: [`panelator hello bytes=${HELLO_BYTES} version=0.0.0-dev+g${sha} w=128 h=64`],
  apply: [screenPlacement, appliedLine(), ...screenSample(sha, 200, 9), ...screenSample(sha, 201, 10), ...screenSample(sha, 202, 11), ...screenSample(sha, 203, 12)],
  repush: [`panelator screen source=push state=unchanged sha256=${SCREEN_SHA} stored=1`, ...screenSample(sha, 204, 13)],
  refused: ["panelator screen source=push state=refused reason=panel", ...screenSample(sha, 205, 14, { push_refused: 1 })],
  offline: [
    "reboot", "ESP-ROM:esp32s3-20210327", banner(sha), status(sha), panelLine(), storageLine, ...runtimeLines().slice(0, -2),
    screenPlacement, appliedLine("boot"), "panelator relay state=retry attempt=1 error=connect in_ms=1000",
    ...screenSample(sha, 19, 0), ...screenSample(sha, 20, 1), ...screenSample(sha, 21, 2), ...screenSample(sha, 22, 3),
  ],
});

export const KEY = "0123456789abcdef";
export const KEY2 = "fedcba9876543210";
export const KEY3 = "00ff00ff00ff00ff";
export const CLAIM_CODE = "ABCD-2345";
const authLine = (key = KEY) => `panelator auth key=${key} bytes=65`;
const setupStatus = (sha: string, up: number, setup: string, screen = "config") => netStatus(sha, up, { screen, pushes: screen === "config" ? 1 : 0, setup });

/** What a healthy board prints during the six provisioning tests (spec 235 AC-20); "reboot" ends what a reset or a write reads. */
export const provisioning = (sha: string) => ({
  created: [authLine()],
  kept: ["reboot", banner(sha), `panelator identity state=loaded key=${KEY}`, authLine()],
  code: [
    "panelator claim state=code", "panelator setup screen=code",
    setupStatus(sha, 300, "code"), setupStatus(sha, 305, "code"), setupStatus(sha, 310, "code"), setupStatus(sha, 315, "code"),
    closed(), "panelator setup screen=none",
  ],
  relayReset: [
    "panelator reset source=relay nvs=ok storage=ok", banner(sha), `panelator identity state=created key=${KEY2}`, screenNone,
    "panelator net config=missing", "panelator portal state=up ssid=panelator-a1b2", setupStatus(sha, 5, "portal", "live"),
  ],
  claimed: [
    "reboot", banner(sha), `panelator identity state=created key=${KEY3}`, "panelator claim state=claimed", "panelator setup screen=claimed",
    setupStatus(sha, 8, "claimed", "live"), setupStatus(sha, 13, "claimed", "live"),
    "panelator claim state=claimed", "panelator screen source=push state=applied placements=1 bytes=190 stored=1", "panelator setup screen=none",
    setupStatus(sha, 18, "none"), setupStatus(sha, 23, "none"),
  ],
  button: [
    "panelator button state=held", "panelator button state=released held_ms=3010", setupStatus(sha, 28, "none"),
    "panelator button state=held", "panelator reset source=button nvs=ok storage=ok", banner(sha), `panelator identity state=created key=${KEY}`, screenNone,
    "panelator tz source=boot state=none zone=- utc_offset_s=0", "panelator portal state=up ssid=panelator-a1b2", "reboot",
  ],
});

/** What a healthy board prints while the five network tests run, and then the window of spike-load. */
export const network = (sha: string) => ({
  join: [netLine(), wifiUp, tasksLine()],
  connect: [certRetry, connected],
  traffic: [netStatus(sha, 20), netStatus(sha, 25), netStatus(sha, 30)],
  close: [closed()],
  down: [netStatus(sha, 35, { net: "wifi" }), netStatus(sha, 40, { net: "wifi" }), netStatus(sha, 45, { net: "wifi" }), gap(20_000)],
  again: [connected, netStatus(sha, 50, { connects: 2 })],
  silent: [closed("timeout", 0), connected],
  spike: spikeWindow(sha),
  ...screens(sha),
  ...provisioning(sha),
  ...timeTests(sha),
});
export const networkLines = (sha: string, over: Partial<ReturnType<typeof network>> = {}) => Object.values({ ...network(sha), ...over }).flat();

export class FakeSerial implements Serial {
  opens: { port: string; options: SerialOptions }[] = [];
  private clock: FakeClock;
  private scripts: string[][];
  constructor(clock: FakeClock, scripts: string[][]) {
    this.clock = clock;
    this.scripts = scripts;
  }
  async open(port: string, options: SerialOptions): Promise<SerialSession> {
    this.opens.push({ port, options });
    if (options.again) return this.session(this.rebooted.shift() ?? []);
    const whole = [...(this.scripts.shift() ?? [])];
    // A "reboot" line ends this read: what follows is what the board prints after a reset a test asks for, up to the next.
    const [first = [], ...rest] = splitAtReboot(whole);
    this.rebooted = rest;
    return this.session(first);
  }
  /** The lengths of the BOOT holds asked of the reader, in milliseconds. */
  holds: number[] = [];
  private rebooted: string[][] = [];
  private session(lines: string[]): SerialSession {
    return {
      nextLine: async (ms) => {
        while (lines[0]?.startsWith("gap:")) {
          const left = Number(lines[0].slice(4));
          if (left > ms) {
            lines[0] = gap(left - ms);
            this.clock.t += ms;
            return null;
          }
          lines.shift();
          this.clock.t += left;
          ms -= left;
        }
        const l = lines.shift();
        if (l !== undefined) {
          this.clock.t += 50;
          return l;
        }
        this.clock.t += ms;
        return null;
      },
      holdBoot: async (ms) => {
        this.holds.push(ms);
        this.clock.t += ms;
      },
      close: async () => {},
    };
  }
}

const splitAtReboot = (lines: string[]): string[][] => {
  const parts: string[][] = [[]];
  for (const l of lines) {
    if (l === "reboot") parts.push([]);
    else parts[parts.length - 1]!.push(l);
  }
  return parts;
};

export class FakeFlasher implements Flasher {
  calls: string[] = [];
  chip: boolean[] = [];
  flashes: boolean[] = [];
  throwOnFlash = false;
  async chipQuery(): Promise<ToolResult> {
    this.calls.push("chip");
    return { ok: this.chip.shift() ?? true, output: "chip query" };
  }
  extras: (ExtraImage | undefined)[] = [];
  written: ExtraImage[] = [];
  async writeImage(_port: string, image: ExtraImage): Promise<ToolResult> {
    this.written.push(image);
    return { ok: this.flashes.shift() ?? true, output: "write output" };
  }
  async flash(_port: string, dir: string, extra?: ExtraImage): Promise<ToolResult> {
    this.calls.push(`flash:${dir}`);
    this.extras.push(extra);
    if (this.throwOnFlash) throw new Error("docker exploded");
    return { ok: this.flashes.shift() ?? true, output: "flash output" };
  }
}

export class FakeStub implements Stub {
  signals: StubSignal[] = [];
  readonly options: StubOptions;
  private list: StubEvent[];
  constructor(options: StubOptions, list: StubEvent[]) {
    this.options = options;
    this.list = list;
  }
  events = () => this.list;
  waitForEvent = async (name: string, _ms: number, after?: StubEvent) =>
    this.list.slice(after === undefined ? 0 : this.list.indexOf(after) + 1).find((e) => e.event === name) ?? null;
  signal = (s: StubSignal) => {
    this.signals.push(s);
  };
  exited = async () => this.signals.some((s) => s !== "SIGSTOP");
}

export class FakeRelay implements RelayRig {
  certs: string[] = [];
  stubs: FakeStub[] = [];
  stoppedAll = 0;
  failStart = false;
  key = KEY;
  authValid = true;
  stats: Record<string, unknown> = { received: 100, received_bytes: 99 * 66 + HELLO_BYTES, malformed: 0 };
  version = `0.0.0-dev+g${SHA}`;
  /** Events a stub does not emit. */
  silent: string[] = [];
  /** The previous stub's options: a board whose clock the previous stub set past the certificate's dates refuses the next stub's. */
  private previous?: StubOptions;
  /** What genCert writes as ca.pem. */
  ca = "-----BEGIN X-----\nfake\n-----END X-----\n";
  async genCert(dir: string) {
    this.certs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ca.pem"), this.ca);
    writeFileSync(join(dir, "server.pem"), SERVER_PEM);

  }
  async start(options: StubOptions) {
    if (this.failStart) throw new Error(`the relay stub did not start listening: cannot bind ${options.host}:${options.port}`);
    const expired = options.time === true && options.timeStartMs === undefined && this.previous?.timeStartMs !== undefined;
    this.previous = options;
    const events: StubEvent[] = options.certDir.endsWith("impostor")
      ? [{ event: "handshake_failed", peer: "192.168.7.31:5000" }]
      : [
          { event: "listening", addr: `${options.host}:${options.port}` }, { event: "connected", conn: 1 },
          ...(expired ? [] : [{ event: "hello", conn: 1, firmware_version: this.version, panel: { width: 128, height: 64 }, bytes: HELLO_BYTES }]),
          ...(options.challenge
            ? [
                { event: "auth", conn: 1, key_sha256: `${this.key}${"0".repeat(48)}`, valid: this.authValid },
                { event: "auth", conn: 2, key_sha256: `${this.key}${"0".repeat(48)}`, valid: this.authValid },
                ...(options.claimCode !== undefined ? [{ event: "sent", conn: 1, type: "claim_code" }] : []),
                ...(options.claimedName !== undefined ? [{ event: "sent", conn: 1, type: "claimed" }] : []),
                ...(options.factoryReset ? [{ event: "sent", conn: 1, type: "factory_reset" }] : []),
              ]
            : []),
          ...(options.pushScreen === undefined ? [] : [{ event: "push", conn: 1, bytes: SCREEN_BYTES, sha256: SCREEN_SHA }]),
          ...(options.time
            ? [{ event: "time", conn: 1, unix_ms: options.timeStartMs ?? hostClock.now(), timezone: options.timeZone ?? "UTC", rule: options.timeRule ?? "UTC0", bytes: 60 }]
            : []),
          { event: "stats", conn: 1, ...this.stats },
        ];
    const stub = new FakeStub(options, events.filter((e) => !this.silent.includes(e.event)));
    this.stubs.push(stub);
    return stub;
  }
  async stopAll() {
    this.stoppedAll++;
  }
}

export class FakeNvs implements NvsGenerator {
  calls: { dir: string; csv: string; bin: string; size: number; text: string; ca: string }[] = [];
  ok = true;
  async generate(dir: string, csv: string, bin: string, size: number) {
    this.calls.push({ dir, csv, bin, size, text: readFileSync(join(dir, csv), "utf8"), ca: readFileSync(join(dir, "net-ca.pem"), "utf8") });
    if (this.ok) writeFileSync(join(dir, bin), "nvs");
    return { ok: this.ok, output: `generator output quoting ${NET.psk}` };
  }
}

/** The network file in a directory of its own, with the modes the harness asks for. */
export function netFile(content: unknown = NET, modes = { file: 0o600, dir: 0o700 }): string {
  const dir = mkdtempSync(join(tmpdir(), "hil-netfile-"));
  const path = join(dir, "rig-net.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  chmodSync(path, modes.file);
  chmodSync(dir, modes.dir);
  return path;
}

export function makeBuild(): string {
  const dir = mkdtempSync(join(tmpdir(), "hil-build-"));
  mkdirSync(join(dir, "bootloader"));
  writeFileSync(join(dir, "bootloader/bootloader.bin"), "b");
  writeFileSync(join(dir, "panelator.bin"), "app");
  mkdirSync(join(dir, "partition_table"));
  writeFileSync(join(dir, "partition_table/partition-table.bin"), Buffer.from(LARGE_TABLE, "hex"));
  writeFileSync(
    join(dir, "flasher_args.json"),
    JSON.stringify({
      flash_settings: { flash_mode: "dio", flash_size: "16MB", flash_freq: "80m" },
      flash_files: { "0x0": "bootloader/bootloader.bin", "0x8000": "partition_table/partition-table.bin", "0x10000": "panelator.bin" },
      extra_esptool_args: { chip: "esp32s3" },
    }),
  );
  return dir;
}

export interface Rig {
  clock: FakeClock;
  flasher: FakeFlasher;
  serial: FakeSerial;
  cache: string;
  deps: RunDeps;
  written: HilResult[];
  relay: FakeRelay;
  nvs: FakeNvs;
}

export function rig(scripts: string[][], opts: { ports?: string[]; lastGood?: string } = {}): Rig {
  const clock = new FakeClock();
  const flasher = new FakeFlasher();
  const serial = new FakeSerial(clock, scripts);
  const cache = mkdtempSync(join(tmpdir(), "hil-cache-"));
  if (opts.lastGood) storeLastGood(cache, makeBuild(), opts.lastGood);
  const written: HilResult[] = [];
  const relay = new FakeRelay();
  const nvs = new FakeNvs();
  const deps: RunDeps = {
    flasher,
    serial,
    clock,
    config,
    cache,
    ports: { env: {}, list: () => opts.ports ?? ["usb-1a86_USB_Serial-if00-port0", "usb-FIBOCOM_L850"], exists: () => true },
    isAlive: () => true,
    network: { env: { PANELATOR_HIL_NET: netFile() }, relay, nvs },
    writeResult: (r) => {
      const errors = schemaErrors(r);
      if (errors) throw new Error(`invalid: ${errors}`);
      written.push(r);
    },
  };
  return { clock, flasher, serial, cache, deps, written, relay, nvs };
}

/** A self-signed certificate, valid until 2036-12-10: the stub's server.pem as the time tests read it. */
export const SERVER_PEM = `-----BEGIN CERTIFICATE-----
MIIBfTCCASOgAwIBAgIUDasiTbnwmOtlQyCyWkb9eF19pMowCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIxMzEzNTc1NVoXDTM2MTIxMDEz
NTc1NVowFDESMBAGA1UEAwwJbG9jYWxob3N0MFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAE4HG2ZrGGhqGQI+b4O5+AEFka+psz8hNWotUKQQyBo2+kGSQkIGl0GOnc
6YHMBA83ocgIVPnVVyLoVK37EkcwMKNTMFEwHQYDVR0OBBYEFN+9845RFLeCIJcl
mtbYwk9MUnJUMB8GA1UdIwQYMBaAFN+9845RFLeCIJclmtbYwk9MUnJUMA8GA1Ud
EwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhAI2leeDSxHZaYoqQ2bDN0J14
RIXxTFPk6qJl1EKzxyrkAiAC/F5Dre7L3AW1XCk787E6nMYStJpPViwPaMn9EF/D
lg==
-----END CERTIFICATE-----
`;
export const NOT_AFTER_MS = notAfterMs(SERVER_PEM);

/** The host's time in the time tests, whole seconds so that the rule's transition is a round number. */
export const HOST_S = HOST_MS / 1000;
/** The second the rule of time-rule starts daylight time: the host's time plus 60 s. */
export const TRANSITION_S = HOST_S + 60;

const clockStatus = (sha: string, up: number, unixS: number, offset: number, o: { clock?: string; screen?: string } = {}) =>
  `${netStatus(sha, up, { screen: o.screen ?? "config", pushes: 1 })} clock=${o.clock ?? "set"} unix_s=${unixS} utc_offset_s=${offset}`;
const timeLine = (unixMs: number, zone: string, first: boolean) => `panelator time unix_ms=${unixMs} zone=${zone} first=${first ? 1 : 0}`;
const tzRelay = (state: string, zone: string, offset: number) => `panelator tz source=relay state=${state} zone=${zone} utc_offset_s=${offset}`;

/** What a healthy board prints during the three time tests (spec 247 AC-12); "reboot" ends what a reset or a write reads. */
export const timeTests = (sha: string) => ({
  timeSet: [
    banner(sha), "panelator tz source=boot state=none zone=- utc_offset_s=0", screenPlacement, appliedLine("push"),
    timeLine(HOST_MS, "Asia/Kolkata", true), tzRelay("stored", "Asia/Kolkata", 19800),
    clockStatus(sha, 400, HOST_S, 19800), callsLine(0, { module: "clock", hz: 1, calls: 50 }),
    clockStatus(sha, 405, HOST_S, 19800), callsLine(0, { module: "clock", hz: 1, calls: 55 }),
    clockStatus(sha, 410, HOST_S, 19800), callsLine(0, { module: "clock", hz: 1, calls: 60 }),
    clockStatus(sha, 415, HOST_S, 19800), callsLine(0, { module: "clock", hz: 1, calls: 65 }),
  ],
  timeRule: [
    timeLine(HOST_MS + 20_000, "Etc/Panelator-Test", false), tzRelay("stored", "Etc/Panelator-Test", 0),
    clockStatus(sha, 420, HOST_S + 25, 0), clockStatus(sha, 425, TRANSITION_S - 5, 0), clockStatus(sha, 430, TRANSITION_S + 1, 0),
    clockStatus(sha, 435, TRANSITION_S + 5, 3600),
    "reboot",
    banner(sha), "panelator tz source=boot state=loaded zone=Etc/Panelator-Test utc_offset_s=0",
    clockStatus(sha, 23, 5, 0, { clock: "unset" }), clockStatus(sha, 28, 10, 0, { clock: "unset" }),
  ],
  timeCerts: [
    "panelator relay state=connected attempt=1 ms=800", timeLine(NOT_AFTER_MS + 86_400_000, "UTC", true),
    "panelator relay state=closed reason=peer_closed code=1001 after_s=3",
    certRetry, certRetry, certRetry,
    "reboot",
    banner(sha), "panelator relay state=connected attempt=1 ms=800", timeLine(HOST_MS, "UTC", true),
    "panelator relay state=closed reason=peer_closed code=1001 after_s=3", "panelator relay state=connected attempt=1 ms=900",
    "reboot",
    banner(sha),
  ],
});
