// `provision-claim-push` on a simulated board and rig (spec 246 AC-5 to AC-10).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ApiResponse, Backend } from "../src/backend-runner.ts";
import type { Board } from "../src/board.ts";
import { DUMP_REQUEST, withhold } from "../src/dump.ts";
import type { Portal } from "../src/portal.ts";
import type { Frame } from "../src/png.ts";
import type { ProvisionKit } from "../src/provision-kit.ts";
import type { Scene } from "../src/screen-scene.ts";
import { drawSetupText } from "../src/setup-text.ts";
import type { TestOutcome } from "../src/suite/index.ts";
import { provisionClaimPush } from "../src/suite/provision-claim-push.ts";
import { results } from "../src/suite/provisioning.ts";
import { config, FakeClock, KEY, NET, netStatus, SHA } from "./fakes.ts";
import { dumpLines } from "./dump-lines.ts";

const here = new URL(".", import.meta.url).pathname;
const SSID = "panelator-a1b2";
const PASSWORD = "K7M2QX4P"; // the fixture's QR
const CODE = "ABCD-2345";
const TOKEN = "login-token-xyz";
const DB_PASSWORD = "db-password-123";
const TIME = { unix_ms: 1700000000123, offset_s: 3600 };
const panel = config.expected.panel;
const portalPixels = (): Frame => ({ width: 128, height: 64, data: new Uint8Array(readFileSync(join(here, "fixtures/portal-frame.rgb"))) });
const clockFrame = (): Frame => ({ width: panel.w, height: panel.h, data: Uint8Array.from({ length: panel.w * panel.h * 3 }, (_, i) => (i * 13) % 251) });
const PAGE = '<form><input name="ssid"><input name="pass"><input name="backend" required></form><details><summary>Advanced</summary></details>';

interface Knobs {
  setupFirst?: string;
  blackPortal?: boolean;
  codeFrame?: Frame;
  joinFails?: boolean;
  page?: string;
  probe?: { status: number; headers: Record<string, string> };
  noTrust?: boolean;
  claimAnswer?: unknown;
  boards?: unknown[];
  noApplied?: boolean;
  boardFrame?: Frame;
  dropPart?: boolean;
  prior?: TestOutcome["status"] | "none";
  noProvision?: boolean;
  noDevice?: boolean;
  noRelay?: boolean;
  noCaKey?: boolean;
  noLoginLink?: boolean;
  noBoot?: boolean;
  busy?: boolean;
}

async function scenario(k: Knobs = {}) {
  const clock = new FakeClock();
  const lines: string[] = [];
  const times: number[] = [];
  const push = (...ls: string[]): void => ls.forEach((l) => (lines.push(l), times.push(clock.t)));
  const calls: string[] = [];
  const kept: Record<string, Buffer> = {};
  const scenes: Scene[] = [];
  let phase: "start" | "portal" | "code" | "claimed" | "none" = "start";
  const golden = clockFrame();
  let booted = false;
  const BOOT_NET = `panelator net config=ok host=${NET.host} port=${NET.port} path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca`;

  const portal: Portal = {
    async checkFree() {
      if (k.busy) throw new Error("the portal interface wlan1 holds an active connection");
    },
    async join() {
      calls.push("join");
      if (k.joinFails) throw new Error("join: nmcli connection up exited 4: Error: Connection activation failed");
    },
    async get(path) {
      calls.push(`GET ${path}`);
      if (path === "/generate_204") return { ...(k.probe ?? { status: 302, headers: { location: "http://192.168.4.1/" } }), body: "" };
      return { status: 200, headers: {}, body: k.page ?? PAGE };
    },
    async post(path, form) {
      calls.push(`POST ${path} ${JSON.stringify(form)}`);
      push("panelator portal state=done", `panelator net config=ok host=${NET.host} port=${NET.port} path=/relay up_rate=0 up_size=64 max_down=65536${k.noTrust ? " trust=ca" : " trust=bundle"}`);
      push(`panelator auth key=${KEY} bytes=65`, "panelator claim state=code", "panelator setup screen=code");
      phase = "code";
      return { status: 200, headers: {}, body: "connected" };
    },
    async leave() {
      calls.push("leave");
    },
  };
  const backend: Backend = {
    async api(method, path, o): Promise<ApiResponse> {
      calls.push(`${method} ${path}`);
      const json = (body: unknown, status = 200, headers: ApiResponse["headers"] = {}): ApiResponse => ({ status, headers, body });
      if (path === "/api/v0/auth/email") return json({}, 202);
      if (path === "/api/v0/auth/email/verify") return json({}, 200, { "set-cookie": [`panelator_session=cookie-value; HttpOnly; Path=/`] });
      if (path === "/api/v0/boards/claim") {
        expect(o?.body).toEqual({ code: CODE, name: "HIL board" });
        push("panelator claim state=claimed", "panelator setup screen=claimed");
        phase = "claimed";
        return json(k.claimAnswer ?? { id: "board-1", name: "HIL board" });
      }
      if (path === "/api/v0/boards") return json({ boards: k.boards ?? [{ id: "board-1", name: "HIL board" }] });
      if (path.endsWith("/screens")) return json({ id: "screen-1", revision: 1 }, 201);
      if (path.endsWith("/apply")) {
        if (!k.noApplied) push("panelator screen source=push state=applied placements=1 bytes=190 stored=1", "panelator setup screen=none", netStatus(SHA, 400, { screen: "config", pushes: 1, setup: "none" }));
        phase = "none";
        return json({ applied_at: "now", pushed: true });
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
    async loginToken() {
      if (k.noLoginLink) throw new Error("the backend logged no login link within 20 s");
      return TOKEN;
    },
    logLines: () => ["INFO the store is ready", `WARN login link for hil@example.com: ${TOKEN}`, `WARN ${DB_PASSWORD} at 192.168.7.20`].filter((l) => !/login link|token|DB|\d+\.\d+\.\d+\.\d+/.test(l)),
    async stop() {
      calls.push("backend stopped");
    },
  };
  const kit: ProvisionKit = {
    wifi: { ssid: "rig-wifi-name", psk: "rig-passphrase" },
    host: NET.host,
    port: NET.port,
    portalIf: "wlan1",
    hasPortalInterface: async () => !k.noDevice,
    async checkRigCa() {
      calls.push("ca");
      if (k.noCaKey) throw new Error("the rig CA key is missing: run `pnpm -F @panelator/hil run rig-ca` and commit tools/hil/rig-ca.pem");
    },
    async startBackend() {
      calls.push("backend started");
      return backend;
    },
    portal: () => portal,
    async runTestHost(scene) {
      scenes.push(scene);
      return golden;
    },
    keep(name, data) {
      kept[name] = data;
      return `/tmp/hil-e2e-x/${name}`;
    },
    cleanup() {
      calls.push("cleanup");
    },
  };

  const board: Board = {
    commit: SHA,
    config,
    mode: "interp",
    lines: () => lines,
    now: () => clock.now(),
    arrivedAt: (i) => times[i]!,
    waitForLine: async (_p, ms) => {
      // The boot after reset-button's write-back arrives on the first read, as on the rig.
      if (!booted && !k.noBoot) {
        booted = true;
        push(`panelator boot sha=${SHA} idf=v5.5.6 flash_mb=16 psram_mb=8 reset=poweron`, "panelator identity state=created key=0000000000000000", BOOT_NET);
        return BOOT_NET;
      }
      clock.t += ms;
      return null;
    },
    async holdBoot(ms) {
      calls.push(`hold ${ms}${booted ? "" : " before the boot"}`);
      push("panelator button state=held", "panelator reset source=button nvs=ok storage=ok", `panelator boot sha=${SHA} idf=v5.5.6 flash_mb=16 psram_mb=8 reset=sw`, `panelator identity state=created key=${KEY}`, "panelator screen source=boot state=none", "panelator net config=missing", `panelator portal state=up ssid=${SSID}`);
      phase = "portal";
    },
    async writeLine(line) {
      expect(line).toBe(DUMP_REQUEST);
      if (phase === "portal") push(...dumpLines(k.blackPortal ? { width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) } : portalPixels(), { setup: k.setupFirst ?? "portal" }));
      else if (phase === "code") push(...dumpLines(k.codeFrame ?? drawSetupText(CODE, panel.w, panel.h), { setup: "code" }));
      else push(...dumpLines(k.boardFrame ?? golden, { setup: "none", ...TIME, ...(k.dropPart ? { drop: 3 } : {}) }));
    },
    async writeNetwork() {
      calls.push("write network");
    },
    ...(k.noRelay
      ? {}
      : {
          relay: {
            genCert: async () => {},
            start: async () => {
              throw new Error("no stub");
            },
            stopAll: async () => void calls.push("stop stubs"),
            problem: null,
            host: NET.host,
            port: NET.port,
            certDir: "",
            impostorDir: "",
          },
        }),
    ...(k.noProvision ? {} : { provision: kit }),
  };
  results.set(board, new Map([["reset-button", k.prior === "none" ? "fail" : (k.prior ?? "pass")]]));
  const outcome = await provisionClaimPush.run(board);
  return { outcome, calls, kept, scenes, lines, board };
}

const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });

describe("provision-claim-push (spec 246 AC-5 to AC-9)", () => {
  it("passes on a healthy rig, in order, and the scene is the clock at the dump's time with tick 0", async () => {
    const { outcome, calls, scenes } = await scenario();
    expect(outcome).toMatchObject({ status: "pass" });
    expect(outcome.message).toContain("steps:");
    expect(calls.slice(0, 5)).toEqual(["ca", `hold ${config.expected.provisioning.hold_long_s * 1000}`, "stop stubs", "backend started", "join"]);
    expect(calls).toContain("GET /generate_204");
    expect(calls).toContain(`POST / ${JSON.stringify({ ssid: "rig-wifi-name", pass: "rig-passphrase", backend: `https://${NET.host}:${NET.port}` })}`);
    expect(calls.indexOf("POST /api/v0/boards/claim")).toBeGreaterThan(calls.indexOf("POST /api/v0/auth/email/verify"));
    // Whatever the outcome: the portal left, the backend stopped, the keys removed, the network written back.
    expect(calls.slice(-4)).toEqual(["leave", "backend stopped", "cleanup", "write network"]);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]).toMatchObject({ panel: { width: panel.w, height: panel.h }, start_unix_ms: TIME.unix_ms, utc_offset_s: TIME.offset_s, ticks: [0] });
    expect(scenes[0]!.placements[0]).toMatchObject({ module: "clock", x: 0, y: 0, width: 64, height: 32 });
  });

  it("skips when reset-button did not pass, with no relay rig, with no equipment and with no portal interface", async () => {
    expect((await scenario({ prior: "fail" })).outcome).toEqual({ status: "skip", message: "reset-button did not pass" });
    expect((await scenario({ noRelay: true })).outcome).toEqual({ status: "skip", message: "the run has no relay rig" });
    expect((await scenario({ noProvision: true })).outcome).toMatchObject({ status: "skip", message: expect.stringContaining("--backend, --test-host, --modules") });
    const none = await scenario({ noDevice: true });
    expect(none.outcome).toEqual({ status: "skip", message: "NetworkManager lists no WiFi device named wlan1" });
    expect(none.calls).toEqual([]);
    expect((await scenario({ noProvision: true })).calls).toEqual([]);
  });

  const cases: [string, Knobs, string][] = [
    ["the portal interface holds a connection", { busy: true }, "step portal interface: the portal interface wlan1 holds an active connection"],
    ["the rig CA key is not the committed certificate's", { noCaKey: true }, "step rig CA: the rig CA key is missing: run `pnpm -F @panelator/hil run rig-ca`"],
    ["the board does not boot after reset-button's write-back", { noBoot: true }, "step boot: no net line of the boot after reset-button wrote the network configuration back within 60 s"],
    ["the first dump is not the portal", { setupFirst: "none" }, "step portal screen: the frame dump says setup=none, not portal"],
    ["the portal frame holds no QR code", { blackPortal: true }, "no QR code decodes"],
    ["the board's access point cannot be joined", { joinFails: true }, "step join: join: nmcli connection up exited 4"],
    ["the form's backend field is not required", { page: PAGE.replace(" required", "") }, "the backend field is not required"],
    ["the form's backend field is inside details", { page: '<form><input name="ssid"><input name="pass"><details><input name="backend" required></details></form>' }, "inside <details>"],
    ["the connectivity probe is not redirected", { probe: { status: 200, headers: {} } }, "GET /generate_204 answered 200"],
    ["the board does not trust the bundle", { noTrust: true }, "no net config=ok line ending trust=bundle"],
    ["the code on the panel is not the frame spec 235 draws", { codeFrame: (() => { const f = drawSetupText(CODE, panel.w, panel.h); f.data.fill(255, 0, 3); return f; })() }, "a pixel outside the text is lit at 0,0"],
    ["the login link never comes", { noLoginLink: true }, "step login: the backend logged no login link"],
    ["the claim's answer is another board", { claimAnswer: { id: "x", name: "other" } }, "the claim's answer is not the claimed board"],
    ["the account holds two boards", { boards: [{ name: "HIL board" }, { name: "b" }] }, "holds 2 boards"],
    ["the board does not apply the screen", { noApplied: true }, "no screen source=push state=applied line"],
    ["the dump has a missing part", { dropPart: true }, "step frame: the frame dump 1 is missing part 3 of 171"],
  ];
  for (const [what, knobs, message] of cases) {
    it(`fails naming the step when ${what}, and still cleans up and writes the network back`, async () => {
      const { outcome, calls } = await scenario(knobs);
      expect(outcome).toMatchObject(failing(message));
      // The backend starts after the portal screen's dump: before that there is none to stop.
      if (calls.includes("backend started")) expect(calls.slice(-4)).toEqual(["leave", "backend stopped", "cleanup", "write network"]);
      else expect(calls.slice(-3)).toEqual(["leave", "cleanup", "write network"]);
    });
  }

  it("names the first differing pixel with both colours and keeps both frames as PNG", async () => {
    const wrong = clockFrame();
    wrong.data[(3 * panel.w + 4) * 3] ^= 0xff;
    const { outcome, kept } = await scenario({ boardFrame: wrong });
    expect(outcome).toMatchObject(failing("differs from the test host's at 4,3: board #"));
    expect(outcome.status === "fail" && outcome.message).toMatch(/board #[0-9a-f]{6}, host #[0-9a-f]{6}/);
    expect(Object.keys(kept).sort()).toEqual(["board-frame.png", "host-frame.png"]);
    expect(kept["board-frame.png"]!.subarray(0, 4).toString("latin1")).toContain("PNG");
  });

  it("publishes no dump data, portal password, login link or database password, whatever fails", async () => {
    const wrong = clockFrame();
    wrong.data[0] ^= 0xff;
    const dumpData = dumpLines(wrong)[1]!.split("data=")[1]!;
    const runs = [{ boardFrame: wrong }, { claimAnswer: { id: "x", name: "other" } }, { dropPart: true }, { noTrust: true }, { joinFails: true }];
    for (const knobs of runs) {
      const { outcome, board } = await scenario(knobs);
      const published = JSON.stringify(outcome);
      for (const secret of [dumpData, PASSWORD, CODE, TOKEN, DB_PASSWORD, "rig-passphrase", "cookie-value"]) expect(published).not.toContain(secret);
      // What the console log publishes of the board's lines.
      const log = withhold(board.lines().join("\n"));
      for (const secret of [dumpData, PASSWORD, CODE]) expect(log).not.toContain(secret);
    }
  });
});
