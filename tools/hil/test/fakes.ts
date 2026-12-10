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
export const conformanceLine = (errors = 0) => `panelator conformance scenes=4 frames=31 errors=${errors} ms=900`;
export const budgetLine = (ended = config.expected.runtime.budget_us + 200, result = "overrun", budget = config.expected.runtime.budget_us) =>
  `panelator budget budget_us=${budget} ended_us=${ended} result=${result}`;
/** What the runtime prints between the panel line and the content loop. */
export const runtimeLines = (mode = "interp") => [
  runtimeLine({ mode }), placementLine(0), placementLine(1), placementLine(2), ...frameLines(), conformanceLine(), budgetLine(),
];
/** A healthy boot: the banner, the first status line, the panel line, the runtime's lines and three status lines. */
export const bootLines = (sha: string, mode = "interp") => [
  "ESP-ROM:esp32s3-20210327", banner(sha), status(sha), panelLine(), ...runtimeLines(mode),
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
}
export const netStatus = (sha: string, up: number, o: NetStatus = {}) => {
  const rx = o.rx ?? up * 20;
  return `${widgetStatus(sha, up, { ...(o.frames === undefined ? {} : { frames: o.frames }), late: o.late ?? 0, fps: o.fps ?? "60.00" }).replace("resets=0", `resets=${o.resets ?? 0}`)} net=${o.net ?? "up"} connects=${o.connects ?? 1} rx=${rx} rx_bytes=${o.rx_bytes ?? rx * 1027} rx_malformed=${o.rx_malformed ?? 0} tx=${o.tx ?? up * 5} tx_bytes=${(o.tx ?? up * 5) * 66} tx_skipped=0`;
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
export const callsLine = (i: number, o: { hz?: number; calls?: number; us_avg?: number; us_max?: number; overruns?: number } = {}) =>
  `panelator calls i=${i} module=m${i} hz=${o.hz ?? 1} calls=${o.calls ?? 0} us_avg=${o.us_avg ?? 300} us_max=${o.us_max ?? 900} overruns=${o.overruns ?? 0}`;
/** A status line of the window of spike-load with its three calls lines. */
export const spikeSample = (sha: string, up: number, o: NetStatus & { calls?: number } = {}) => [
  netStatus(sha, up, o),
  ...[0, 1, 2].map((i) => callsLine(i, { calls: o.calls ?? up })),
];
/** The window of spike-load: 120 s of status lines after the reconnect test. */
export const spikeWindow = (sha: string, from = 55) => Array.from({ length: 25 }, (_, k) => spikeSample(sha, from + 5 * k)).flat();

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
    const lines = [...(this.scripts.shift() ?? [])];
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
      close: async () => {},
    };
  }
}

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
  waitForEvent = async (name: string) => this.list.find((e) => e.event === name) ?? null;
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
  stats: Record<string, unknown> = { received: 100, received_bytes: 6600, malformed: 0 };
  /** Events a stub does not emit. */
  silent: string[] = [];
  /** What genCert writes as ca.pem. */
  ca = "-----BEGIN X-----\nfake\n-----END X-----\n";
  async genCert(dir: string) {
    this.certs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ca.pem"), this.ca);
  }
  async start(options: StubOptions) {
    if (this.failStart) throw new Error(`the relay stub did not start listening: cannot bind ${options.host}:${options.port}`);
    const events: StubEvent[] = options.certDir.endsWith("impostor")
      ? [{ event: "handshake_failed", peer: "192.168.7.31:5000" }]
      : [{ event: "listening", addr: `${options.host}:${options.port}` }, { event: "connected", conn: 1 }, { event: "stats", conn: 1, ...this.stats }];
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
