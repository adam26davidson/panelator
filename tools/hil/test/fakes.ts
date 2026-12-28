import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type { Frame } from "../src/frame.ts";
import type { PortalRequests, RequestTarget, Run } from "../src/portal.ts";
import { dumpLines } from "./dump-lines.ts";
import { frameOfA, NAME_A, NAME_B, NAME_C } from "../src/suite/assets.ts";
import type { ExtraImage, Flasher, ToolResult } from "../src/flasher.ts";
import type { NvsGenerator } from "../src/net-config.ts";
import type { RelayRig, Stub, StubEvent, StubOptions, StubSignal } from "../src/relay-stub.ts";
import { storeLastGood } from "../src/last-good.ts";
import type { Clock } from "../src/lock.ts";
import { schemaErrors, type HilResult } from "../src/result.ts";
import type { RunDeps } from "../src/run.ts";
import type { Serial, SerialOptions, SerialSession } from "../src/serial.ts";
import { goldenHashes } from "../src/suite/golden-frames.ts";

export const SHA = "a".repeat(40);
/** The host's time as the fake stub and the fake board agree on it. */
export const HOST_MS = Date.now();
/** A certificate for the stub's server.pem: the time tests read its notAfter (2027-01-13). */
export const SERVER_CERT = readFileSync(new URL("./fixture-server-cert.pem", import.meta.url), "utf8");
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
export const conformanceLine = (errors = 0) => `panelator conformance scenes=10 frames=50 errors=${errors} ms=900`;
export const budgetLine = (ended = config.expected.runtime.budget_us + 200, result = "overrun", budget = config.expected.runtime.budget_us) =>
  `panelator budget budget_us=${budget} ended_us=${ended} result=${result}`;
/** Spec 579's off-screen board evidence, separate from ordinary golden frames. */
export const declarationLines = () => [
  ...["pn_abi_version", "pn_update_hz", "pn_width", "pn_height"].flatMap((ex) =>
    ["random_u32", "draw_pixel"].map((imp) => `panelator declaration-check export=${ex} import=${imp} token=trap result=pass`)),
  "panelator declaration-check cases=8 result=pass",
];
/** What the runtime prints between the panel line and the content loop. */
export const storageLine = "panelator storage state=mounted total=4063232 used=20480";
export const screenNone = "panelator screen source=boot state=none";
export const runtimeLines = (mode = "interp") => [
  runtimeLine({ mode }), placementLine(0), placementLine(1), placementLine(2), ...frameLines(), conformanceLine(), budgetLine(), ...declarationLines(), screenNone,
];
/** The lines with n filler lines before the first conformance line (they cost 50 ms each in fake time). */
export const lengthened = (lines: string[], n: number): string[] => {
  if (n <= 0) return lines;
  const at = lines.findIndex((l) => l.startsWith("panelator conformance "));
  const filler = Array.from({ length: n }, (_, i) => `panelator filler i=${i}`);
  return [...lines.slice(0, at), ...filler, ...lines.slice(at)];
};
/** A healthy boot: the banner, the first status line, the panel line, the runtime's lines and three status lines. */
export const bootLines = (sha: string, mode = "interp") => [
  "ESP-ROM:esp32s3-20210327", banner(sha), `panelator identity state=created key=${KEY}`, status(sha), panelLine(), storageLine, ...runtimeLines(mode),
  widgetStatus(sha, 5), widgetStatus(sha, 10), widgetStatus(sha, 15),
  // Declaration evidence is observed for the full runtime window before the
  // network tests start their stubs; do not emit their scripted replies yet.
  gap(config.timeouts_s.runtime * 1000), ...networkLines(sha),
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
  clock?: string;
  unix_s?: number;
  utc_offset_s?: number;
  /** The relay task's longest send and read (spec 356 AC-3); null leaves the field out, as an older image's line does. */
  relay_send_us_max?: number | null;
  relay_read_us_max?: number | null;
  /** The internal RAM (spec 444 AC-1), above both floors of board.json by default; null leaves the fields out, as an older image's line does. */
  free_internal?: number | null;
  min_internal?: number | null;
}
const usMax = (field: string, value: number | null | undefined, usual: number) => (value === null ? "" : ` ${field}=${value ?? usual}`);
export const netStatus = (sha: string, up: number, o: NetStatus = {}) => {
  const rx = o.rx ?? up * 20;
  return `${widgetStatus(sha, up, { ...(o.frames === undefined ? {} : { frames: o.frames }), late: o.late ?? 0, fps: o.fps ?? "60.00" }).replace("resets=0", `resets=${o.resets ?? 0}`)} net=${o.net ?? "up"} connects=${o.connects ?? 1} rx=${rx} rx_bytes=${o.rx_bytes ?? rx * 1027} rx_malformed=${o.rx_malformed ?? 0} tx=${o.tx ?? up * 5} tx_bytes=${(o.tx ?? up * 5) * 66} tx_skipped=0 screen=${o.screen ?? "live"} pushes=${o.pushes ?? 0} push_refused=${o.push_refused ?? 0} rx_unknown=0${o.setup === undefined ? "" : ` setup=${o.setup} msg_refused=0`}${o.clock === undefined ? "" : ` clock=${o.clock} unix_s=${o.unix_s ?? 0} utc_offset_s=${o.utc_offset_s ?? 0}`}${usMax("relay_send_us_max", o.relay_send_us_max, 900)}${usMax("relay_read_us_max", o.relay_read_us_max, 1200)}${o.free_internal === null || o.min_internal === null ? "" : ` free_internal=${o.free_internal ?? 20000} min_internal=${o.min_internal ?? 15000}`}`;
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

export const A_BYTES = 128 * 64 * 3;
export const B_BYTES = 1000 * 600 * 3;
/** The column shift a healthy board's frame has: asset A rotated left by this many columns. */
export const A_SHIFT = 17;
export const rotatedA = (shift = A_SHIFT): Frame => ({ width: 128, height: 64, data: frameOfA(128, 64, shift) });
const assetLine = (name: string, result: string, bytes: number) => `panelator asset name=${name} result=${result} bytes=${bytes}`;
const unchangedLine = `panelator screen source=push state=unchanged sha256=${SCREEN_SHA} stored=1`;

/** What a healthy board prints during the five screen tests, and then after the reset of the last (spec 224 AC-19). */
export const screens = (sha: string) => ({
  hello: [`panelator hello bytes=${HELLO_BYTES} version=0.0.0-dev+g${sha} w=128 h=64`],
  apply: [screenPlacement, appliedLine(), ...screenSample(sha, 200, 9), ...screenSample(sha, 201, 10), ...screenSample(sha, 202, 11), ...screenSample(sha, 203, 12)],
  repush: [`panelator screen source=push state=unchanged sha256=${SCREEN_SHA} stored=1`, ...screenSample(sha, 204, 13)],
  refused: ["panelator screen source=push state=refused reason=panel", ...screenSample(sha, 205, 14, { push_refused: 1 })],
  offline: [
    "reboot", "ESP-ROM:esp32s3-20210327", banner(sha), status(sha), panelLine(), storageLine, ...runtimeLines().slice(0, -1),
    screenPlacement, appliedLine("boot"), "panelator relay state=retry attempt=1 error=connect in_ms=1000",
    ...screenSample(sha, 19, 0), ...screenSample(sha, 20, 1), ...screenSample(sha, 21, 2), ...screenSample(sha, 22, 3),
  ],
});

/** What a healthy board prints during the four asset tests (spec 376 AC-18); the second starts with a reset. */
export const assets = (sha: string) => ({
  assetStore: [assetLine(NAME_A, "stored", A_BYTES), appliedLine(), unchangedLine],
  assetOffline: [
    "reboot", "ESP-ROM:esp32s3-20210327", banner(sha), status(sha), panelLine(), storageLine, ...runtimeLines().slice(0, -1),
    `panelator assets source=boot count=1 bytes=${A_BYTES} removed=0`, screenPlacement, appliedLine("boot"), "panelator relay state=retry attempt=1 error=connect in_ms=1000",
  ],
  assetNoSpace: [gap(5000), assetLine(NAME_B, "stored", B_BYTES), assetLine(NAME_C, "no_space", 0), appliedLine()],
  assetDrop: [gap(5000), "panelator asset-drop names=2 removed=2"],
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
    "panelator reset source=relay nvs=ok storage=ok stack_min=1536", banner(sha), `panelator identity state=created key=${KEY2}`, screenNone,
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
    "panelator button state=held", "panelator reset source=button nvs=ok storage=ok stack_min=1536", banner(sha), `panelator identity state=created key=${KEY}`, screenNone,
    "panelator tz source=boot state=none zone=- utc_offset_s=0", "panelator portal state=up ssid=panelator-a1b2", "reboot", banner(sha), netLine(),
  ],
  /** The boot after reset-button's write-back, the hold of portal-screen and the portal it brings up (spec 280 AC-6). */
  portal: [
    banner(sha), `panelator identity state=loaded key=${KEY}`, netLine(),
    "panelator button state=held", "panelator reset source=button nvs=ok storage=ok stack_min=1536", banner(sha), `panelator identity state=created key=${KEY2}`, screenNone,
    "panelator net config=missing", "panelator portal state=up ssid=panelator-a1b2",
    "panelator portal-diag heap internal=90000 dma=80000 largest=30000", setupStatus(sha, 29, "portal", "live"),
    "panelator portal-diag heap internal=89000 dma=79000 largest=29000", "reboot",
  ],
});

/** What a healthy board prints while the five network tests run, and then the window of spike-load. */
export const network = (sha: string) => {
  // portal-screen is the suite's last test, after the time tests (spec 280 AC-9), so its lines are printed last.
  const { portal, ...provisioningLines } = provisioning(sha);
  return {
  join: [netLine(), wifiUp, tasksLine()],
  connect: [certRetry, connected],
  traffic: [netStatus(sha, 20), netStatus(sha, 25), netStatus(sha, 30)],
  close: [closed()],
  down: [netStatus(sha, 35, { net: "wifi" }), netStatus(sha, 40, { net: "wifi" }), netStatus(sha, 45, { net: "wifi" }), gap(20_000)],
  again: [connected, netStatus(sha, 50, { connects: 2 })],
  silent: [closed("timeout", 0), connected],
  spike: spikeWindow(sha),
  ...screens(sha),
  ...assets(sha),
  ...provisioningLines,
  ...timeBoard(sha),
  portal,
  // portal-join repeats portal-screen's hold and boot (spec 294 AC-6 b); its client line is printed during its join.
  portalJoin: portal,
  };
};
export const networkLines = (sha: string, over: Partial<ReturnType<typeof network>> = {}) => Object.values({ ...network(sha), ...over }).flat();

export class FakeSerial implements Serial {
  opens: { port: string; options: SerialOptions }[] = [];
  private clock: FakeClock;
  private scripts: string[][];
  /** What opens without a reset read (a soak read, the before read of spec 255 AC-3); an open with no entry left reads nothing. */
  private passive: string[][];
  /** The shared ordered list of the fake hardware's opens, chip queries and flashes. */
  order: string[];
  constructor(clock: FakeClock, scripts: string[][], passive: string[][] = [], order: string[] = []) {
    this.clock = clock;
    this.scripts = scripts;
    this.passive = passive;
    this.order = order;
  }
  /** Makes the open with this 1-based number (every open counts) reject with the message (spec 494 AC-5). */
  rejectOpen?: { at: number; message: string };
  async open(port: string, options: SerialOptions): Promise<SerialSession> {
    this.opens.push({ port, options });
    if (this.rejectOpen && this.opens.length === this.rejectOpen.at) throw new Error(this.rejectOpen.message);
    this.order.push(options.reset ? "open:reset" : "open:passive");
    if (!options.reset && !options.again) return this.session(this.passive.shift() ?? []);
    if (options.again) return this.session(this.rebooted.shift() ?? []);
    const whole = [...(this.scripts.shift() ?? [])];
    // A "reboot" line ends this read: what follows is what the board prints after a reset a test asks for, up to the next.
    const [first = [], ...rest] = splitAtReboot(whole);
    this.rebooted = rest;
    return this.session(first);
  }
  /** The lines written to the board, and the frame its dump request is answered with (spec 280 AC-4 a). */
  written: string[] = [];
  frame?: Frame;
  /** The first dump requests, which the asset tests make (spec 376 AC-18), are answered with this frame; 0 for a run without them. */
  assetDumps = 0;
  assetFrame: Frame | undefined = rotatedA();
  private dumps = 0;
  frameSetup = "portal";
  /** The lengths of the BOOT holds asked of the reader, in milliseconds. */
  holds: number[] = [];
  private rebooted: string[][] = [];
  /** Puts lines at the front of what the board prints next (the board prints while the harness does something else). */
  inject = (..._lines: string[]): void => {};
  private session(lines: string[]): SerialSession {
    this.inject = (...more) => void lines.unshift(...more);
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
          if (!l.startsWith("panelator frame ")) this.clock.t += 50;
          return l;
        }
        this.clock.t += ms;
        return null;
      },
      holdBoot: async (ms) => {
        this.holds.push(ms);
        this.clock.t += ms;
      },
      write: async (line) => {
        this.written.push(line);
        if (line === "panelator dump-frame") {
          const forAssets = ++this.dumps <= this.assetDumps;
          const frame = forAssets ? this.assetFrame : this.frame;
          if (frame) lines.unshift(...dumpLines(frame, { setup: forAssets ? "none" : this.frameSetup, id: this.written.length }));
        }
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
  /** The shared ordered list of the fake hardware's opens, chip queries, flashes and image writes. */
  order: string[] = [];
  chip: boolean[] = [];
  flashes: boolean[] = [];
  throwOnFlash = false;
  /** Host notes (spec 494) for the next chip queries, flashes and image writes, in order; undefined for none. */
  chipNotes: (string | undefined)[] = [];
  flashNotes: (string | undefined)[] = [];
  writeNotes: (string | undefined)[] = [];
  private noted(r: ToolResult, queue: (string | undefined)[]): ToolResult {
    const note = queue.shift();
    return note === undefined ? r : { ...r, note };
  }
  async chipQuery(): Promise<ToolResult> {
    this.calls.push("chip");
    this.order.push("chip");
    return this.noted({ ok: this.chip.shift() ?? true, output: "chip query" }, this.chipNotes);
  }
  extras: (ExtraImage | undefined)[] = [];
  written: ExtraImage[] = [];
  /** What each written image file held at the write; null for a file that was not there. */
  writtenBytes: (string | null)[] = [];
  async writeImage(_port: string, image: ExtraImage): Promise<ToolResult> {
    this.order.push("write");
    this.written.push(image);
    this.writtenBytes.push(existsSync(image.file) ? readFileSync(image.file, "utf8") : null);
    return this.noted({ ok: this.flashes.shift() ?? true, output: "write output" }, this.writeNotes);
  }
  async flash(_port: string, dir: string, extra?: ExtraImage): Promise<ToolResult> {
    this.calls.push(`flash:${dir}`);
    this.order.push("flash");
    this.extras.push(extra);
    if (this.throwOnFlash) throw new Error("docker exploded");
    return this.noted({ ok: this.flashes.shift() ?? true, output: "flash output" }, this.flashNotes);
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
  /** An event that arrives after the stub was made (spec 478 tests: during shutdown, or one no wait asked for). */
  add = (e: StubEvent): void => {
    this.list.push(e);
  };
  waitForEvent = async (name: string, _ms: number, after?: StubEvent) =>
    this.list.slice(after === undefined ? 0 : this.list.indexOf(after) + 1).find((e) => e.event === name) ?? null;
  /** Called with each signal, for a test that wants the time it came. */
  onSignal?: (s: StubSignal, stub: FakeStub) => void;
  signal = (s: StubSignal) => {
    this.signals.push(s);
    this.onSignal?.(s, this);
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
  /** Given to every stub started. */
  onSignal?: (s: StubSignal, stub: FakeStub) => void;
  /** The host's time in milliseconds, which a stub with --time and no start sends. */
  hostMs = HOST_MS;
  /** Whether the stub started right after one whose clock is past the certificate's dates sees no hello (the board refuses it). */
  refusesExpired = true;
  private pastSeen = false;
  /** The assets the board holds, as the stubs' hellos list them and their pushes and drops change them (spec 376). */
  held: { name: string; bytes: number }[] = [];
  /** A result the board gives an asset in place of the one its budget decides. */
  assetResults: Record<string, string> = {};
  /** What a hello lists in place of the held assets; null leaves `assets` out. */
  inventory?: (held: { name: string; bytes: number }[]) => { name: string; bytes: number }[] | null;
  /** Hellos of a second connection a stub sees. */
  reconnects = 0;
  /** What genCert writes as ca.pem. */
  ca = "-----BEGIN X-----\nfake\n-----END X-----\n";
  async genCert(dir: string) {
    this.certs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ca.pem"), this.ca);
    writeFileSync(join(dir, "server.pem"), SERVER_CERT);
  }
  /** When set, each start and stopAll adds an entry to it (the flasher's ordered record in a rig). */
  order?: string[];
  /** The number of stopAll calls that reject with `stopError`. */
  stopFailures = 0;
  stopError = "the stubs could not be stopped";
  async start(options: StubOptions) {
    this.order?.push("start");
    if (this.failStart) throw new Error(`the relay stub did not start listening: cannot bind ${options.host}:${options.port}`);
    const events: StubEvent[] = options.certDir.endsWith("impostor")
      ? [{ event: "handshake_failed", peer: "192.168.7.31:5000" }]
      : [
          { event: "listening", addr: `${options.host}:${options.port}` }, { event: "connected", conn: 1 },
          { event: "hello", conn: 1, firmware_version: this.version, panel: { width: 128, height: 64 }, bytes: HELLO_BYTES, ...this.helloAssets() },
          ...Array.from({ length: this.reconnects }, (_, k) => ({ event: "hello", conn: k + 2, firmware_version: this.version, panel: { width: 128, height: 64 }, bytes: HELLO_BYTES })),
          ...this.assetEvents(options),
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
          ...(options.time ? [{ event: "time", conn: 1, unix_ms: options.timeStartMs ?? this.hostMs, timezone: options.timeZone ?? "UTC", rule: options.timeRule ?? "UTC0", bytes: 60 }] : []),
          { event: "stats", conn: 1, ...this.stats },
        ];
    const refused = this.refusesExpired && this.pastSeen;
    this.pastSeen = options.timeStartMs !== undefined && options.timeZone === "UTC";
    const stub = new FakeStub(options, events.filter((e) => !this.silent.includes(e.event) && !(refused && e.event === "hello")));
    if (this.onSignal) stub.onSignal = this.onSignal;
    this.stubs.push(stub);
    return stub;
  }
  private helloAssets(): { assets?: { name: string; bytes: number }[] } {
    const listed = this.inventory ? this.inventory(this.held) : this.held.map((h) => ({ ...h }));
    return listed === null ? {} : { assets: listed };
  }
  /** The drop and the assets a stub with these options sends to a hello, and what the board answers. */
  private assetEvents(options: StubOptions): StubEvent[] {
    const events: StubEvent[] = [];
    const names = (options.dropAssets ?? []).filter((n) => this.held.some((h) => h.name === n));
    if (names.length > 0) {
      events.push({ event: "drop", conn: 1, names });
      this.held = this.held.filter((h) => !names.includes(h.name));
    }
    for (const a of options.pushAssets ?? []) {
      if (this.held.some((h) => h.name === a.name)) continue;
      const bytes = a.width * a.height * 3 * a.frames;
      const result = this.assetResults[a.name] ?? (this.held.reduce((n, h) => n + h.bytes, 0) + bytes <= 3_500_000 ? "stored" : "no_space");
      if (result === "stored") {
        this.held.push({ name: a.name, bytes });
        events.push({ event: "asset", conn: 1, name: a.name, bytes });
      }
      events.push({ event: "asset_result", conn: 1, name: a.name, result });
    }
    return events;
  }
  /** Called by each stopAll with the stubs started so far, for an event that arrives during shutdown. */
  onStopAll?: (stubs: FakeStub[]) => void;
  async stopAll() {
    this.order?.push("stopAll");
    this.stoppedAll++;
    if (this.stopFailures > 0) {
      this.stopFailures--;
      throw new Error(this.stopError);
    }
    this.onStopAll?.(this.stubs);
  }
}

export class FakeNvs implements NvsGenerator {
  calls: { dir: string; csv: string; bin: string; size: number; text: string; ca: string }[] = [];
  ok = true;
  note?: string;
  async generate(dir: string, csv: string, bin: string, size: number): Promise<ToolResult> {
    this.calls.push({ dir, csv, bin, size, text: readFileSync(join(dir, csv), "utf8"), ca: readFileSync(join(dir, "net-ca.pem"), "utf8") });
    if (this.ok) writeFileSync(join(dir, bin), "nvs");
    return { ok: this.ok, output: `generator output quoting ${NET.psk}`, ...(this.note ? { note: this.note } : {}) };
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

/** The two requests of portal-join, answered as a healthy portal answers them (spec 294 AC-5). */
export const okRequests = async (target?: RequestTarget): Promise<PortalRequests> => {
  target?.redirecting?.();
  return { page: { status: 200, failed: [] }, redirect: { status: 302, failed: [] } };
};

export interface Rig {
  clock: FakeClock;
  flasher: FakeFlasher;
  serial: FakeSerial;
  cache: string;
  deps: RunDeps;
  written: HilResult[];
  relay: FakeRelay;
  nvs: FakeNvs;
  /** The texts the evidence writer was given (spec 478). */
  evidence: string[];
}

/** Console lines of `bytes` each, for a console longer than the result's 32 KiB; distinct by `tag` and index. */
export const longConsole = (tag: string, count: number, bytes = 250): string[] =>
  Array.from({ length: count }, (_, i) => `${tag} ${i} ${"x".repeat(bytes)}`);

export function rig(scripts: string[][], opts: { ports?: string[]; lastGood?: string; passive?: string[][]; cache?: string } = {}): Rig {
  const clock = new FakeClock();
  const flasher = new FakeFlasher();
  const serial = new FakeSerial(clock, scripts, opts.passive ?? [], flasher.order);
  serial.frame = portalFrame();
  serial.assetDumps = 2;
  const cache = opts.cache ?? mkdtempSync(join(tmpdir(), "hil-cache-"));
  if (opts.lastGood) storeLastGood(cache, makeBuild(), opts.lastGood);
  const written: HilResult[] = [];
  const evidence: string[] = [];
  const relay = new FakeRelay();
  relay.order = flasher.order;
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
    commands: new FakeNm({ device: true, onPortalUp: () => serial.inject("panelator portal-diag client=joined aid=1 stations=1") }).run,
    requests: okRequests,
    writeEvidence: (text) => {
      evidence.push(text);
    },
    writeResult: (r) => {
      const errors = schemaErrors(r);
      if (errors) throw new Error(`invalid: ${errors}`);
      written.push(r);
    },
  };
  return { clock, flasher, serial, cache, deps, written, relay, nvs, evidence };
}

/** The portal's frame of the committed fixture: its QR code is WIFI:T:WPA;S:panelator-a1b2;P:K7M2QX4P;; (test values). */
export const PORTAL_PASSWORD = "K7M2QX4P";
export const portalFrame = (): Frame => ({ width: 128, height: 64, data: new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures/portal-frame.rgb"))) });

export interface NmOptions {
  /** The portal interface is a WiFi device (default false). */
  device?: boolean;
  /** The device holds an active connection. */
  busy?: boolean;
  /** The frequency the rig's network is listed on; null: not listed. */
  rigFreq?: number | null;
  /** The scan that first lists the board's access point (1 is the first; Infinity never). */
  portalFrom?: number;
  /** nmcli's error text of the probe's and of the portal's activation; null: it works. */
  probeError?: string | null;
  portalError?: string | null;
  deleteFails?: boolean;
  /** What journalctl -k prints. */
  kernel?: string;
  /** journalctl is refused; dmesg's ISO-timestamped output. */
  journalFails?: boolean;
  dmesg?: string;
  /** Called when the portal's connection is brought up (the board prints during the join). */
  onPortalUp?: () => void;
  onProbeUp?: () => void;
  onPortalDown?: () => void;
  /** The address the portal interface holds ("192.168.4.2/24"); null: none. Default 192.168.4.2/24. */
  address?: string | null;
  /** Connections that already exist (their names), listed by `connection show`. */
  existing?: string[];
}

/** A fake of nmcli and the kernel's log: records every call, and the mode and content of each password file at its use. */
export class FakeNm {
  calls: string[][] = [];
  files: { mode: number; dirMode: number; content: string }[] = [];
  live = new Set<string>();
  deleted: string[] = [];
  scans: Record<string, number> = {};
  options: NmOptions;
  constructor(options: NmOptions = {}) {
    this.options = options;
  }
  run: Run = async (cmd, args) => {
    this.calls.push([cmd, ...args]);
    const o = this.options;
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    const fail = (stderr: string) => ({ code: 1, stdout: "", stderr });
    if (cmd === "journalctl") return o.journalFails ? fail("not permitted") : ok(o.kernel ?? "");
    if (cmd === "dmesg") return o.dmesg === undefined ? fail("not permitted") : ok(o.dmesg);
    if (cmd !== "nmcli") return fail("unknown command");
    const [a, b] = args.filter((x) => !x.startsWith("-") && x !== "SSID,FREQ,CHAN,SIGNAL" && x !== "DEVICE,TYPE,STATE" && x !== "NAME" && x !== "IP4.ADDRESS" && !/^\d+$/.test(x));
    if (a === "device" && b === "status") return ok(o.device ? `wlan0:wifi:connected\nwlan1:wifi:${o.busy ? "connected" : "disconnected"}\n` : "wlan0:wifi:connected\n");
    if (a === "device" && b === "show") return ok(o.address === null ? "" : `${o.address ?? "192.168.4.2/24"}\n`);
    if (a === "connection" && b === "show") return ok([...this.live, ...(o.existing ?? [])].join("\n") + "\n");
    if (a === "device" && b === "wifi" && args.includes("rescan")) return ok();
    if (a === "device" && b === "wifi") {
      const n = (this.scans.list = (this.scans.list ?? 0) + 1);
      const rows: string[] = [];
      if (o.rigFreq !== null && o.rigFreq !== undefined) rows.push(`${NET.ssid}:${o.rigFreq}:${o.rigFreq < 2500 ? 6 : 36}:71`);
      else if (o.rigFreq === undefined) rows.push(`${NET.ssid}:2437:6:71`);
      if (n >= (o.portalFrom ?? 1)) rows.push("panelator-a1b2:2412:1:80");
      return ok(`${rows.join("\n")}\n`);
    }
    if (a === "connection" && b === "add") {
      const name = args[args.indexOf("con-name") + 1]!;
      this.live.add(name);
      return ok();
    }
    if (a === "connection" && b === "up") {
      const name = args[args.indexOf("id") + 1]!;
      const pf = args.indexOf("passwd-file");
      if (pf >= 0) {
        const file = args[pf + 1]!;
        this.files.push({ mode: statSync(file).mode & 0o777, dirMode: statSync(join(file, "..")).mode & 0o777, content: readFileSync(file, "utf8") });
      }
      if (name.startsWith("panelator-hil-probe")) o.onProbeUp?.();
      else o.onPortalUp?.();
      const error = name.startsWith("panelator-hil-probe") ? o.probeError : o.portalError;
      return error ? fail(error) : ok();
    }
    if (a === "connection" && b === "down") {
      if (args.some((arg) => arg.startsWith("panelator-hil-portal"))) o.onPortalDown?.();
      return ok();
    }
    if (a === "connection" && b === "delete") {
      if (o.deleteFails) return fail("could not delete");
      const gone = args[args.indexOf("id") + 1]!;
      this.live.delete(gone);
      this.deleted.push(gone);
      if (o.existing) o.existing = o.existing.filter((n) => n !== gone);
      return ok();
    }
    return fail(`unexpected nmcli ${args.join(" ")}`);
  };
}

const clockSample = (sha: string, up: number, calls: number, clock: string, unixS: number, offset: number) => [
  netStatus(sha, up, { screen: "config", pushes: 1, setup: "none", clock, unix_s: unixS, utc_offset_s: offset }),
  callsLine(0, { module: "clock", hz: 1, calls }),
];
const secondsNow = () => Math.floor(Date.now() / 1000);
export const TIME_RULE_ZONE = "Etc/Panelator-Test";
export const timeLine = (unixMs: number, zone: string, first: number) => `panelator time unix_ms=${unixMs} zone=${zone} first=${first}`;
export const tzLine = (source: string, state: string, zone: string, offset: number) => `panelator tz source=${source} state=${state} zone=${zone} utc_offset_s=${offset}`;

/** What a healthy board prints during the three time tests (spec 247 AC-12); "reboot" ends what a reset or a write reads. */
export const timeBoard = (sha: string, o: { setMs?: number; pastMs?: number; hostMs?: number } = {}) => {
  const now = secondsNow();
  const setMs = o.setMs ?? HOST_MS;
  const pastMs = o.pastMs ?? Date.parse(new X509Certificate(SERVER_CERT).validTo) + 86_400_000;
  const hostMs = o.hostMs ?? HOST_MS;
  return {
    timeSet: [
      "reboot", banner(sha), tzLine("boot", "none", "-", 0), screenNone, screenPlacement, appliedLine(), timeLine(setMs, "Asia/Kolkata", 1), tzLine("relay", "stored", "Asia/Kolkata", 19800),
      ...clockSample(sha, 10, 10, "set", now, 19800), ...clockSample(sha, 15, 15, "set", now, 19800), ...clockSample(sha, 20, 20, "set", now, 19800),
    ],
    timeRule: [
      timeLine(setMs + 70_000, TIME_RULE_ZONE, 0), tzLine("relay", "stored", TIME_RULE_ZONE, 0),
      // A status line every 5 s of the harness's clock, for the minute before T, then the first one after it.
      ...Array.from({ length: 11 }, (_, k) => [gap(5000), ...clockSample(sha, 25 + 5 * k, 25 + 5 * k, "set", now + 5 * k, 0)]).flat(),
      gap(9500), ...clockSample(sha, 90, 90, "set", now + 65, 3600),
      "reboot", banner(sha), tzLine("boot", "loaded", TIME_RULE_ZONE, 0), netStatus(sha, 5, { clock: "unset", unix_s: 5, utc_offset_s: 0 }),
    ],
    timeCert: [
      "panelator relay state=connected attempt=1 ms=700", timeLine(pastMs, "UTC", 1), tzLine("relay", "stored", "UTC", 0),
      "panelator relay state=retry attempt=1 error=cert in_ms=1000", "panelator relay state=retry attempt=2 error=cert in_ms=2000",
      "reboot", banner(sha), netLine(), "panelator relay state=connected attempt=1 ms=700", timeLine(hostMs, "UTC", 1), "panelator relay state=connected attempt=1 ms=700",
    ],
  };
};

/** A fake link probe that is clean until `degrade()` is called, then retransmits a tenth of what it sends (spec 432). */
export function switchedProbe(): { probe: (clock: { t: number }) => import("../src/link.ts").LinkProbe; degrade: (clock: { t: number }) => void } {
  const base = new FakeClock().t;
  let since: number | null = null;
  return {
    probe: (clock) => async () => {
      const ms = clock.t - base;
      return { rtt_ms: 5, bytes_sent: ms, bytes_retrans: since === null ? 0 : Math.round((clock.t - since) * 0.1) };
    },
    degrade: (clock) => {
      since = clock.t;
    },
  };
}
