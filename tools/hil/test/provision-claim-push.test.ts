// provision-claim-push (spec 309 AC-6 to AC-10): its pass, each failing step, each skip, and the clean-up and write-back
// after every outcome, at the run's boundary so that what is checked is what is published.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../src/board.ts";
import { main, type CliDeps } from "../src/cli.ts";
import { OUTPUT_LIMIT } from "../src/result.ts";
import { runHil } from "../src/run.ts";
import { suite, type HilTest } from "../src/suite/index.ts";
import { provisionClaimPush } from "../src/suite/provision-claim-push.ts";
import { results } from "../src/suite/provisioning.ts";
import {
  bootLines, CLAIM_CODE, FakeClock, FakeFlasher, FakeNm, FakeNvs, FakeRelay, FakeSerial, gap, makeBuild, NET, netFile, netStatus, panelLine,
  PORTAL_PASSWORD, portalFrame, provisioning, rig, SHA, type NmOptions,
} from "./fakes.ts";
import { appliedLines, clockFrame, CONNECT_LINES, COOKIE_VALUE, DB_PASSWORD, FakeE2e, savedLine, SUBMIT_LINES, TOKEN, type E2eFakeOptions } from "./e2e-fakes.ts";

vi.mock("../src/portal.ts", async (orig) => ({ ...(await orig<typeof import("../src/portal.ts")>()), portalRequests: (await import("./fakes.ts")).okRequests }));
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date());
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRETS = [PORTAL_PASSWORD, CLAIM_CODE, TOKEN, COOKIE_VALUE, DB_PASSWORD, NET.psk, NET.ssid, "hil@example.com", "data=", "aa:bb:cc:dd:ee:ff", "#token="];
const safe = (value: unknown): void => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const bad of SECRETS) expect(text).not.toContain(bad);
};

interface Over {
  e2e?: E2eFakeOptions | null;
  nm?: NmOptions;
  join?: "pass" | "fail";
  relay?: boolean;
  boot?: (lines: string[]) => string[];
  frameAtStart?: boolean;
  noDump?: boolean;
  writeFails?: boolean;
  /** Changes the board the test is given. */
  board?: (board: Board) => void;
  requests?: { page: string[]; redirect: string[] };
}

/** portal-join's result given, then the test alone, on the boot its write-back brought up. */
async function scenario(over: Over = {}) {
  const portal = provisioning(SHA).portal.filter((l) => l !== "reboot");
  const r = rig([[panelLine(), ...(over.boot ? over.boot(portal) : portal)]]);
  if (over.frameAtStart === false) r.serial.frame = { width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) };
  if (over.noDump) r.serial.frame = undefined;
  if (over.requests) {
    const { page, redirect } = over.requests;
    r.deps.requests = async () => ({ page: { status: 200, failed: page }, redirect: { status: 302, failed: redirect } });
  }
  const e2e = over.e2e === null ? null : new FakeE2e(r.serial, over.e2e);
  if (e2e) r.deps.e2e = e2e;
  if (over.writeFails) r.flasher.writeImage = async (_port, image) => {
    r.flasher.written.push(image);
    return { ok: false, output: "write output" };
  };
  const nm = new FakeNm({ device: true, onPortalUp: () => r.serial.inject("panelator portal-diag client=joined aid=1 stations=1"), ...over.nm });
  r.deps.commands = nm.run;
  if (over.relay === false) delete r.deps.network;
  const before: HilTest = { name: "portal-join", async run(board) {
    await board.waitForLine(/panelator panel /, 100);
    board.wait = r.clock.sleep;
    over.board?.(board);
    results.set(board, new Map([["portal-join", over.join ?? "pass"]]));
    return { status: "pass" };
  } };
  r.deps.tests = [before, provisionClaimPush];
  const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
  const test = result.tests.find((t) => t.name === "provision-claim-push")!;
  safe(result);
  safe(r.written);
  return { r, e2e, nm, result, test, message: test.message ?? "" };
}

describe("provision-claim-push (spec 309 AC-6)", () => {
  it("is the suite's last but one test, after portal-join, and internal-ram is the last (spec 444 AC-6)", () => {
    expect(suite.slice(-3).map((t) => t.name)).toEqual(["portal-join", "provision-claim-push", "internal-ram"]);
  });

  it("submits, claims, pushes the clock and finds the board's frame equal to the host's", async () => {
    const { r, e2e, nm, test, message } = await scenario();
    expect(test.status, message).toBe("pass");
    expect(message).toContain("ssid=panelator-a1b2");
    expect(message).toContain("frame=equal");
    expect(message).toContain("unix_ms=0 offset_s=0");
    expect(message).toMatch(/frame sha256 [0-9a-f]{64}/);
    for (const step of ["rig-ca", "backend", "boot", "hold", "dump", "qr", "not-tried", "scan", "join", "address", "page", "redirect", "submit", "connect", "code", "login", "claim", "screen", "frame", "secret", "cleanup"]) {
      expect(message).toMatch(new RegExp(`[ :]${step}=\\d+ ms`));
    }
    expect(e2e!.submitted).toEqual([{ ssid: NET.ssid, pass: NET.psk, backend: `https://${NET.host}:${NET.port}` }]);
    expect(e2e!.requests.map((q) => `${q.method} ${q.path}`)).toEqual([
      "POST /api/v0/auth/email", "POST /api/v0/auth/email/verify", "POST /api/v0/boards/claim", "GET /api/v0/boards",
      "POST /api/v0/boards/b1/screens", "POST /api/v0/boards/b1/screens/s1/apply",
    ]);
    expect(e2e!.requests[2]).toMatchObject({ body: { code: CLAIM_CODE, name: "HIL board" }, cookie: `panelator_session=${COOKIE_VALUE}` });
    expect(e2e!.requests[5]!.body).toEqual({ revision: 3 });
    expect(e2e!.scenes[0]).toMatchObject({ ticks: [0], start_unix_ms: 0, utc_offset_s: 0, panel: { width: 128, height: 64 } });
    expect(e2e!.log).toEqual(["rig-ca", "start", "submit", "stop", "cleanup"]);
    expect(r.relay.stoppedAll).toBeGreaterThan(0);
    expect(r.flasher.written).toHaveLength(1);
    expect(nm.live.size).toBe(0);
  });

  it.each([
    ["portal-join did not pass", { join: "fail" as const }],
    ["the run has no relay rig", { relay: false }],
    ["--backend, --test-host and --modules", { e2e: null }],
  ])("is skipped, doing nothing: %s", async (why, over) => {
    const { r, e2e, test, message, nm } = await scenario(over);
    expect(test.status).toBe("skip");
    expect(message).toContain(why);
    expect(e2e?.log ?? []).toEqual([]);
    expect(r.serial.holds).toEqual([]);
    expect(r.flasher.written).toHaveLength(0);
    expect(nm.calls).toEqual([]);
  });

  const cases: [string, Over, RegExp][] = [
    ["rig-ca", { e2e: { rigCa: "the rig CA key is missing: run `pnpm -F @panelator/hil run rig-ca`" } }, /run `pnpm -F @panelator\/hil run rig-ca`/],
    ["backend", { e2e: { backendFails: true } }, /listening/],
    ["boot", { boot: (l) => l.filter((x) => !x.startsWith("panelator net config=ok")) }, /write-back/],
    ["hold", { boot: (l) => l.filter((x) => !x.startsWith("panelator reset ")) }, /reset source=button/],
    ["qr", { frameAtStart: false }, /QR/],
    ["dump", { noDump: true }, /no frame dump/],
    ["page", { requests: { page: ["form"], redirect: [] } }, /GET \/ failed: form/],
    ["redirect", { requests: { page: [], redirect: ["location"] } }, /generate_204 failed: location/],
    ["not-tried", { nm: { device: false } }, /no-device/],
    ["scan", { nm: { portalFrom: Infinity } }, /join failed/],
    ["join", { nm: { portalError: "activation failed" } }, /join failed/],
    ["address", { nm: { address: null } }, /192\.168\.4\.0|<ip>/],
    ["submit", { e2e: { submit: { status: 200, form: true, connected: false }, submitLines: ["panelator portal state=join-failed reason=timeout"], connectLines: [] } }, /answer=200 form=yes portal lines: .*join-failed reason=timeout/s],
    ["submit", { e2e: { submit: { status: null, form: false, connected: false }, submitLines: ["panelator portal-diag client=left aid=1 stations=0", "panelator portal state=done"], connectLines: [] } }, /answer=none done=yes client=left x1/],
    ["submit", { e2e: { submit: { status: null, form: false, connected: false }, submitLines: [], connectLines: [] } }, /answer=none done=no client=left x0/],
    ["submit", { e2e: { submitLines: [], connectLines: [] } }, /no portal state=done/],
    ["submit", { e2e: { submitLines: ["panelator portal state=done", savedLine(5)], connectLines: [] } }, /up_rate=0/],
    ["connect", { e2e: { connectLines: CONNECT_LINES.slice(1) } }, /auth key/],
    ["connect", { e2e: { connectLines: ["panelator auth key=0000000000000000 bytes=65", ...CONNECT_LINES.slice(1)] } }, /identity key/],
    ["connect", { e2e: { connectLines: [gap(130_000), ...CONNECT_LINES] } }, /auth key/],
    ["code", { e2e: { codeSetup: "portal" } }, /setup=portal, not code/],
    ["code", { e2e: { codeFrame: clockFrame() } }, /neither white nor black|outside the text/],
    ["login", { e2e: { verify: { status: 401 } } }, /answered 401/],
    ["login", { e2e: { verify: { headers: {} } } }, /no session cookie/],
    ["claim", { e2e: { claim: { status: 409 } } }, /answered 409/],
    ["claim", { e2e: { claimLines: [] } }, /claim state=claimed/],
    ["claim", { e2e: { boards: [{ name: "HIL board" }, { name: "other" }] } }, /holds 2 boards/],
    ["screen", { e2e: { applyLines: appliedLines(5) } }, /tx=0/],
    ["screen", { e2e: { applyLines: [] } }, /state=applied/],
    ["screen", { e2e: { applyLines: [...appliedLines().filter((l) => !l.startsWith("panelator screen ")), ...appliedLines().filter((l) => l.startsWith("panelator screen "))] } }, /no status line says setup=none/],
    ["connect", { e2e: { connectLines: [...CONNECT_LINES.slice(1), CONNECT_LINES[0]!] } }, /claim state=code/],
    ["frame", { e2e: { golden: { width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) } } }, /first at 0,0 board #c80000 host #000000; \d+ pixel\(s\) differ; unix_ms=0 offset_s=0/],
    ["secret", { e2e: { applyLines: [`panelator note ${CLAIM_CODE}`, ...appliedLines()] } }, /claim code/],
    ["cleanup", { e2e: { cleanupLeft: ["the certificate directory"] } }, /certificate directory/],
    ["cleanup", { e2e: { stopLeft: ["the container x"] } }, /the container x/],
  ];
  it.each(cases)("fails at step %s, cleans up and writes the network back", async (step, over, what) => {
    const { r, e2e, nm, test, message } = await scenario(over);
    expect(test.status, message).toBe("fail");
    expect(message.startsWith(`${step}: `), message).toBe(true);
    expect(message).toMatch(what);
    expect(r.flasher.written).toHaveLength(1);
    expect(nm.live.size).toBe(0);
    expect(e2e!.log).toContain("cleanup");
    if (e2e!.log.includes("start") && !over.e2e?.backendFails) expect(e2e!.log).toContain("stop");
    if (step === "frame") expect(e2e!.kept).toHaveLength(1);
  });

  it("has a failed GET / be the last request of the portal", async () => {
    const asked: (boolean | undefined)[] = [];
    await scenario({
      board: (board) => {
        board.requests = async (target) => {
          asked.push(target.stopAtPageFailure);
          return { page: { status: 500, failed: ["status"] }, redirect: { status: null, failed: [] } };
        };
      },
    });
    expect(asked).toEqual([true]);
  });

  it("keeps the lines of the hold and the boot in a passing result, which the console's cut cannot take", async () => {
    const { message } = await scenario();
    expect(message).toMatch(/^step hold: panelator button state=held.* \| panelator reset source=button nvs=ok storage=ok stack_min=1536$/m);
    expect(message).toMatch(/^step boot: .*panelator boot .*identity state=created.*portal state=up/m);
  });

  it("publishes a failed start's lines and the container it could not remove", async () => {
    const { message } = await scenario({ e2e: { backendError: { lines: ["INFO migrating"], left: ["the container 9f8e7d6c5b4a"] } } });
    expect(message).toMatch(/^backend: could not remove what an interrupted run left\n.*the container 9f8e7d6c5b4a/);
    expect(message).toMatch(/^backend lines: INFO migrating$/m);
  });

  it("fails at `secret`, after every other step, when the password was printed before its QR code was read", async () => {
    const { e2e, test, message } = await scenario({
      boot: (lines) => lines.flatMap((l) => (l.startsWith("panelator portal state=up") ? [`panelator note ${PORTAL_PASSWORD}`, l] : [l])),
    });
    expect(test.status).toBe("fail");
    expect(message).toMatch(/^secret: .*portal's password/);
    expect(message).toMatch(/^times: .* not-tried=.* submit=.* frame=\d+ ms secret=\d+ ms cleanup=\d+ ms$/m);
    expect(e2e!.submitted).toHaveLength(1);
    expect(message).not.toContain("panelator note");
  });

  it("scrubs a retained step line of secrets registered after it was selected", async () => {
    const { test, message } = await scenario({ e2e: { submitLines: [`panelator portal state=done ${TOKEN} ${COOKIE_VALUE}`, savedLine()] } });
    expect(test.status, message).toBe("pass");
    expect(message).toMatch(/^step submit: panelator portal state=done <withheld> <secret> \| /m);
  });

  it("takes a qualifying status within screen_apply, however many others came first", async () => {
    const [applied, none, status] = appliedLines();
    const other = appliedLines(5)[2]!;
    const { test, message } = await scenario({ e2e: { applyLines: [applied!, none!, other, other, other, other, status!] } });
    expect(test.status, message).toBe("pass");
  });

  it("does not take a qualifying status that arrives after screen_apply", async () => {
    const [applied, none, status] = appliedLines();
    const { test, message } = await scenario({ e2e: { applyLines: [applied!, none!, gap(25_000), status!] } });
    expect(test.status).toBe("fail");
    expect(message).toMatch(/^screen: no status line says setup=none screen=config tx=0 within 20 s/);
  });

  it("quotes what the backend logged while its stop failed", async () => {
    const { message } = await scenario({ e2e: { stopLeft: ["the backend process"], stopLines: ["ERROR shutdown stuck"] } });
    expect(message).toMatch(/^cleanup: .*the backend process/);
    expect(message).toMatch(/^backend lines: .*ERROR shutdown stuck$/m);
  });

  it("takes the two code lines in either order after the authentication", async () => {
    const { test, message } = await scenario({ e2e: { connectLines: [CONNECT_LINES[0]!, CONNECT_LINES[2]!, CONNECT_LINES[1]!] } });
    expect(test.status, message).toBe("pass");
  });

  const CLOSED = "panelator relay state=closed reason=late";
  it("quotes the lines the board printed while a request that failed was awaited", async () => {
    const { test, message } = await scenario({ e2e: { claim: { status: 504 }, claimLines: [CLOSED] } });
    expect(test.status).toBe("fail");
    expect(message).toMatch(/^claim: .*answered 504/);
    expect(message).toMatch(new RegExp(`^lines: .*${CLOSED}`, "m"));
  });

  it("cleans up and reports the first failure when the board's pending lines cannot be read", async () => {
    let refused = 0;
    const { r, e2e, message } = await scenario({
      e2e: { claim: { status: 504 } },
      board: (board) => {
        const drain = board.drain.bind(board);
        board.drain = async () => {
          const claiming = (board.e2e as FakeE2e).requests.some((q) => q.path === "/api/v0/boards/claim");
          if (!claiming) return drain();
          refused++;
          throw new Error("the serial reader is gone");
        };
      },
    });
    expect(refused).toBe(1);
    expect(message).toMatch(/^claim: .*answered 504/);
    expect(message).toContain("the board's pending lines could not be read: the serial reader is gone");
    expect(e2e!.log.slice(-2)).toEqual(["stop", "cleanup"]);
    expect(r.flasher.written).toHaveLength(1);
  });

  it("takes the setup line before the applied line, with a status line after both", async () => {
    const [applied, none, status] = appliedLines();
    const { test, message } = await scenario({ e2e: { applyLines: [none!, applied!, status!] } });
    expect(test.status, message).toBe("pass");
  });

  it("keeps each step's lines in the result, and says which steps have none", async () => {
    const { message } = await scenario();
    expect(message).toMatch(/^step submit: panelator portal state=done \| panelator net config=ok .*trust=bundle$/m);
    expect(message).toMatch(/^step connect: panelator auth key=.* \| panelator claim state=code \| panelator setup screen=code$/m);
    expect(message).toMatch(/^step claim: panelator claim state=claimed \| panelator setup screen=claimed$/m);
    expect(message).toMatch(/^step screen: .*state=applied.*setup screen=none \| panelator status .*tx=0 /m);
    for (const step of ["dump", "code", "frame"]) expect(message).toMatch(new RegExp(`^step ${step}: frame dump .*payload not kept`, "m"));
    for (const step of ["rig-ca", "backend", "address", "page", "redirect", "login", "secret", "cleanup"]) expect(message).toContain(`step ${step}: none`);
  });

  it.each([
    ["scan", { nm: { portalFrom: Infinity } }],
    ["redirect", { board: (board: Board) => { board.requests = async (target) => { target.redirecting?.(); return { page: { status: 200, failed: [] }, redirect: { status: 302, failed: ["location"] } }; }; } }],
  ])("times the failing %s step on its own", async (step, over) => {
    const { message } = await scenario(over);
    expect(message.startsWith(`${step}: `), message).toBe(true);
    expect(message).toMatch(new RegExp(`^times: .* ${step}=\\d+ ms cleanup=\\d+ ms$`, "m"));
  });

  it("keeps the frame's metadata and the safe lines when the secret check fails after the comparison", async () => {
    const { message } = await scenario({ e2e: { applyLines: [`panelator note ${CLAIM_CODE}`, ...appliedLines()] } });
    expect(message).toMatch(/^secret: /);
    expect(message).toContain("frame=equal");
    expect(message).toMatch(/^lines: .*setup screen=none/m);
    expect(message).toContain("backend lines: INFO backend ready");
    expect(message).not.toContain("panelator note");
  });

  it("still has the hold's lines and the frame's metadata when the console's cut takes those lines", async () => {
    const filler = Array.from({ length: 200 }, (_, i) => `panelator filler ${i} ${"x".repeat(400)}`);
    const { result, message } = await scenario({
      // Enough before the hold to fill the log's kept head, and enough after it to fill the tail.
      boot: (lines) => {
        const hold = lines.findIndex((l) => l.startsWith("panelator button "));
        return [...lines.slice(0, hold), ...filler, ...lines.slice(hold)];
      },
      e2e: { submitLines: [...filler, ...SUBMIT_LINES] },
    });
    expect(result.log).not.toContain("button state=held");
    expect(message).toMatch(/^step hold: panelator button state=held/m);
    expect(message).toContain("frame=equal");
    expect(message.length).toBeLessThan(OUTPUT_LIMIT / 4);
  });

  const whole = (message: string): void => {
    expect(message).toContain("ssid=panelator-a1b2");
    expect(message).toContain("frame=equal");
    expect(message).toMatch(/^times: .*rig-ca=\d+ ms.*cleanup=\d+ ms/m);
    expect(message).toMatch(/^lines: .*setup screen=none/m);
    expect(message).toContain("backend lines: INFO backend ready");
  };

  it("keeps the whole evidence when only the clean-up failed", async () => {
    const { message } = await scenario({ e2e: { stopLeft: ["the container x"] } });
    expect(message).toMatch(/^cleanup: .*the container x/);
    whole(message);
  });

  it("keeps the whole evidence when the write-back fails after a pass", async () => {
    const { test, message } = await scenario({ writeFails: true });
    expect(test.status).toBe("fail");
    expect(message).toMatch(/^cleanup: the network configuration was not written back.*writing the network configuration failed/);
    whole(message);
  });

  it("adds a failed write-back to an earlier failure", async () => {
    const { message } = await scenario({ writeFails: true, e2e: { claim: { status: 409 } } });
    expect(message).toMatch(/^claim: .*answered 409/);
    expect(message).toContain("the network configuration was not written back");
    expect(message).toMatch(/^lines: /m);
  });

  it.each([
    ["the claim code", `panelator note ${CLAIM_CODE}`, /claim code/],
    ["the portal's password", `panelator note ${PORTAL_PASSWORD}`, /portal's password/],
    ["the rig's network name in a driver line", `W (9) wifi:ssid ${NET.ssid}`, /rig's network name/],
  ])("finds %s when the board printed it while the host drew its frame", async (_what, line, why) => {
    const portal = provisioning(SHA).portal.filter((l) => l !== "reboot");
    const r = rig([[panelLine(), ...portal]]);
    const e2e = new FakeE2e(r.serial);
    const hostFrame = e2e.hostFrame.bind(e2e);
    e2e.hostFrame = async (scene) => {
      r.serial.inject(line);
      return hostFrame(scene);
    };
    r.deps.e2e = e2e;
    r.deps.tests = [{ name: "portal-join", async run(board) {
      await board.waitForLine(/panelator panel /, 100);
      results.set(board, new Map([["portal-join", "pass"]]));
      return { status: "pass" };
    } }, provisionClaimPush];
    const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
    safe(result);
    expect(result.tests[1]!.message).toMatch(/^secret: /);
    expect(result.tests[1]!.message).toMatch(why);
  });

  it("asks for the code's frame again when the first is of another screen", async () => {
    let asked = 0;
    const portal = provisioning(SHA).portal.filter((l) => l !== "reboot");
    const r = rig([[panelLine(), ...portal]]);
    const e2e = new FakeE2e(r.serial);
    const submit = e2e.submit.bind(e2e);
    e2e.submit = async (target, fields) => {
      const out = await submit(target, fields);
      Object.defineProperty(r.serial, "frameSetup", { configurable: true, get: () => (asked++ === 0 ? "portal" : "code"), set: (value) => Object.defineProperty(r.serial, "frameSetup", { value, writable: true, configurable: true }) });
      return out;
    };
    r.deps.e2e = e2e;
    r.deps.tests = [{ name: "portal-join", async run(board) {
      await board.waitForLine(/panelator panel /, 100);
      results.set(board, new Map([["portal-join", "pass"]]));
      return { status: "pass" };
    } }, provisionClaimPush];
    const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
    expect(result.tests[1]!.status, result.tests[1]!.message).toBe("pass");
  });
});

describe("the whole run with the three artifacts (spec 309 AC-5, AC-11)", () => {
  async function run(o: E2eFakeOptions) {
    const dir = mkdtempSync(join(tmpdir(), "hil-e2e-cli-"));
    const clock = new FakeClock();
    // The third boot into the portal (spec 309 AC-6), after the one portal-join reads.
    const serial = new FakeSerial(clock, [[...bootLines(SHA), ...provisioning(SHA).portal]]);
    serial.frame = portalFrame();
    serial.assetDumps = 2;
    const out: string[] = [];
    const bodies: string[] = [];
    let artifacts: unknown;
    // Lines that hold what was registered later must be redacted too.
    const e2e = new FakeE2e(serial, { ...o, applyLines: [`panelator note ${DB_PASSWORD} ${TOKEN} ${COOKIE_VALUE}`, netStatus(SHA, 59, { setup: "none" }), ...appliedLines()] });
    const deps: CliDeps = {
      env: {
        GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "tok", GITHUB_RUN_ID: "77", GITHUB_EVENT_NAME: "pull_request", GITHUB_SHA: SHA,
        GITHUB_REF: "refs/pull/1/merge", PANELATOR_HIL_CACHE: join(dir, "cache"), PANELATOR_HIL_NET: netFile(),
      },
      fetch: (async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return new Response(JSON.stringify({ id: 1 }), { status: 200 });
      }) as unknown as typeof fetch,
      hardware: { flasher: new FakeFlasher(), serial }, clock, out: (l) => out.push(l), nvs: new FakeNvs(), relayRig: () => new FakeRelay(),
      commands: new FakeNm({ device: true, onPortalUp: () => serial.inject("panelator portal-diag client=joined aid=1 stations=1") }).run,
      listPorts: () => ["usb-1a86_USB_Serial-if00-port0"], portExists: () => true, isAlive: () => true,
      endToEnd: (a) => ((artifacts = a), e2e),
    };
    const resultFile = join(dir, "hil-result.json");
    const code = await main(["run", "--sha", SHA, "--result", resultFile, "--state", join(dir, "check.json"), "--build-dir", makeBuild(), "--relay-stub", "stub", "--backend", "/a/backend", "--test-host", "/a/host", "--modules", "/a"], deps);
    const file = readFileSync(resultFile, "utf8");
    for (const published of [file, out.join("\n"), bodies.join("\n")]) safe(published);
    return { code, artifacts, parsed: JSON.parse(file) as { tests: { name: string; status: string; message?: string }[] } };
  }

  it("passes every test with no skip of the last, and publishes no secret", async () => {
    const { code, artifacts, parsed } = await run({});
    expect(parsed.tests.at(-1), parsed.tests.at(-1)!.message).toMatchObject({ name: "internal-ram", status: "pass" });
    expect(parsed.tests.at(-2), parsed.tests.at(-2)!.message).toMatchObject({ name: "provision-claim-push", status: "pass" });
    expect(artifacts).toEqual({ backend: "/a/backend", testHost: "/a/host", modules: "/a" });
    expect(parsed.tests.at(-3)).toMatchObject({ name: "portal-join", status: "pass" });
    expect(code).toBe(0);
  });

  it("publishes no secret of a failing run either", async () => {
    const { code, parsed } = await run({ golden: { width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) } });
    expect(code).toBe(1);
    expect(parsed.tests.find((t) => t.name === "provision-claim-push")).toMatchObject({ status: "fail" });
  });
});

describe("the three options of the artifacts (spec 309 AC-5)", () => {
  it.each([
    [["--backend", "b"], "--test-host, --modules"],
    [["--test-host", "h", "--modules", "m"], "--backend"],
  ])("exits 2 and touches nothing with only some: %j", async (args, missing) => {
    const out: string[] = [];
    const untouched = new Proxy({}, { get: () => { throw new Error("touched"); } }) as never;
    const code = await main(["run", ...args], { env: {}, fetch: untouched, hardware: untouched, clock: new FakeClock(), out: (l) => out.push(l), listPorts: () => { throw new Error("touched"); } });
    expect(code).toBe(2);
    expect(out.join("\n")).toContain(`missing: ${missing}`);
  });
});
