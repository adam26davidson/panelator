import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main, runUrl, type CliDeps } from "../src/cli.ts";
import { OUTPUT_LIMIT, schemaErrors, type HilResult } from "../src/result.ts";
import { bootLines, longConsole, FakeClock, FakeFlasher, FakeSerial, makeBuild, MAIN_SHA, SHA, banner, status, FakeNvs, FakeRelay, netFile, FakeNm, okRequests, portalFrame, PORTAL_PASSWORD, NET } from "./fakes.ts";
import { storeLastGood } from "../src/last-good.ts";
import { readCount, writeCount, type Count } from "../src/soak-count.ts";

// The cli has no seam for the portal-join requests: the real ones would open sockets to 192.168.4.1.
vi.mock("../src/portal.ts", async (orig) => ({ ...(await orig<typeof import("../src/portal.ts")>()), portalRequests: (await import("./fakes.ts")).okRequests }));

interface Req { method: string; url: string; body: any; auth: string | null }

function setup(scripts: string[][], env: Record<string, string> = {}, passive: string[][] = []) {
  const dir = mkdtempSync(join(tmpdir(), "hil-cli-"));
  const clock = new FakeClock();
  const flasher = new FakeFlasher();
  const serial = new FakeSerial(clock, scripts, passive, flasher.order);
  serial.frame = portalFrame();
  serial.assetDumps = 2;
  const reqs: Req[] = [];
  const out: string[] = [];
  const sleeps: number[] = [];
  const realSleep = clock.sleep;
  clock.sleep = async (ms: number) => { sleeps.push(ms); await realSleep(ms); };
  /** Scripted answers to PATCH requests, consumed in order: a status, or "throw"; none left means 200. */
  const patches: Array<number | "throw"> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    if (init.method === "PATCH" && patches.length > 0) {
      reqs.push({ method: "PATCH", url, body: JSON.parse(init.body as string), auth: null });
      const next = patches.shift()!;
      if (next === "throw") throw new Error("socket hang up");
      return new Response("nope", { status: next });
    }
    reqs.push({ method: init.method!, url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).authorization ?? null });
    return new Response(JSON.stringify({ id: 4242 }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps: CliDeps = {
    env: {
      GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "tok", GITHUB_RUN_ID: "77", GITHUB_EVENT_NAME: "pull_request", GITHUB_SHA: "merge".padEnd(40, "0"),
      GITHUB_REF: "refs/pull/1/merge", PANELATOR_HIL_CACHE: join(dir, "cache"), PANELATOR_HIL_NET: netFile(), ...env,
    },
    fetch: fakeFetch, hardware: { flasher, serial }, clock, out: (l) => out.push(l), nvs: new FakeNvs(), relayRig: () => new FakeRelay(),
    commands: new FakeNm({ device: true, onPortalUp: () => serial.inject("panelator portal-diag client=joined aid=1 stations=1") }).run, listPorts: () => ["usb-1a86_USB_Serial-if00-port0"], portExists: () => true, isAlive: () => true,
  };
  const evidence = join(dir, "hil-console.log");
  const flags = ["--sha", SHA, "--result", join(dir, "hil-result.json"), "--state", join(dir, "check-run.json"), "--console-log", evidence];
  return { dir, deps, flasher, serial, reqs, out, flags, sleeps, patches, clock, evidence };
}

// The time tests compare the board's clock with the host's: freeze the host's date so a slow machine cannot drift it from the fake board's (spec 247 AC-12).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date());
});
afterEach(() => {
  vi.useRealTimers();
});

// The full suite runs two QR decodes now (portal-screen and portal-join): allow a loaded machine more than the default.
vi.setConfig({ testTimeout: 30_000 });

describe("the check run (AC-10)", () => {
  it.each(["before-decode", "during-join", "join-fails"])("withholds secrets in the actual file, console, summary and check text (%s)", async (when) => {
    const lines = bootLines(SHA);
    const mac = "aa:bb:cc:dd:ee:ff";
    if (when === "before-decode") {
      const at = lines.findLastIndex((l) => l.startsWith("panelator portal state=up"));
      lines.splice(at + 1, 0, `panelator note ${PORTAL_PASSWORD} ${NET.psk} ${mac}`);
    }
    const t = setup([lines]);
    const nm = new FakeNm({ device: true,
      ...(when === "join-fails" ? { portalError: `activation failed ${NET.ssid} ${mac}` } : {}),
      ...(when === "during-join" ? { onPortalUp: () => t.serial.inject(`panelator note ${PORTAL_PASSWORD} ${NET.psk} ${mac}`) } : {}),
    });
    t.deps.commands = nm.run;
    await main(["start", ...t.flags], t.deps);
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps)).toBe(1);
    const file = readFileSync(join(t.dir, "hil-result.json"), "utf8");
    const published = JSON.stringify({ file, out: t.out, checks: t.reqs });
    for (const bad of [PORTAL_PASSWORD, NET.psk, NET.ssid, mac, "data="]) expect(published).not.toContain(bad);
    expect(t.reqs.at(-1)!.body.output.text).toBe(file);
  });

  it("posts details_url naming the producing run when the three variables are set (spec 424 AC-4), and omits it when any is unset", async () => {
    const set = setup([bootLines(SHA)], { GITHUB_SERVER_URL: "https://github.com" });
    await main(["start", ...set.flags], set.deps);
    expect(set.reqs[0]!.body.details_url).toBe("https://github.com/o/r/actions/runs/77");
    for (const unset of ["GITHUB_SERVER_URL", "GITHUB_RUN_ID"]) {
      const t = setup([bootLines(SHA)], { GITHUB_SERVER_URL: "https://github.com", [unset]: "" });
      await main(["start", ...t.flags], t.deps);
      expect(t.reqs[0]!.body).not.toHaveProperty("details_url");
    }
    // GITHUB_REPOSITORY is also the API's repository, so the check cannot be posted without it; the URL is still omitted.
    const env = { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "77" };
    expect(runUrl(env)).toBe("https://github.com/o/r/actions/runs/77");
    for (const unset of Object.keys(env)) expect(runUrl({ ...env, [unset]: undefined })).toBeUndefined();
  });

  it("creates it in_progress, then completes it success with exactly the result JSON on a pass", async () => {
    const t = setup([bootLines(SHA)]);
    expect(await main(["start", ...t.flags], t.deps)).toBe(0);
    expect(t.reqs[0]).toMatchObject({ method: "POST", url: "https://api.github.com/repos/o/r/check-runs", auth: "Bearer tok", body: { name: "hil", head_sha: SHA, status: "in_progress" } });
    const build = makeBuild();
    expect(await main(["run", ...t.flags, "--build-dir", build, "--relay-stub", "stub"], t.deps)).toBe(0);
    expect(t.reqs).toHaveLength(2);
    const done = t.reqs[1]!;
    expect(done).toMatchObject({ method: "PATCH", url: "https://api.github.com/repos/o/r/check-runs/4242", body: { status: "completed", conclusion: "success" } });
    const file = readFileSync(join(t.dir, "hil-result.json"), "utf8");
    expect(done.body.output.text).toBe(file);
    expect(done.body.output.title).toBe("hil: pass");
    expect(done.body.output.summary).toMatch(
      /^boot-banner: pass\npanel-boot: pass\nruntime-boot: pass \(panelator runtime .*\)\ngolden-frames: pass \(.*\)\ncall-budget: pass \(.*\)\ndeclaration-imports: pass \((?:.|\n)*?\)\nframe-rate: pass \(.*\)\nruntime-steady: pass \(overruns 0 then 0\)\nwifi-join: pass\nnet-cores: pass\nrelay-connect: pass\nrelay-traffic: pass\nrelay-reconnect: pass\nspike-load: pass \((?:.|\n)*\)$/,
    );
    const result = JSON.parse(file) as HilResult;
    expect(schemaErrors(result)).toBeNull();
    expect(result).toMatchObject({ outcome: "pass", kind: "pr", sha: SHA, run_id: 77 });
  });

  it("hands the probe and the host reader to the run, and the result carries the link (spec 276 AC-2, AC-6)", async () => {
    const t = setup([bootLines(SHA)]);
    const ports: number[] = [];
    t.deps.linkProbe = async (port) => {
      ports.push(port);
      return { rtt_ms: 4, bytes_sent: 1000 * ports.length, bytes_retrans: 0 };
    };
    t.deps.hostKind = () => "wired";
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps)).toBe(0);
    const result = JSON.parse(readFileSync(join(t.dir, "hil-result.json"), "utf8")) as HilResult;
    expect(schemaErrors(result)).toBeNull();
    expect(new Set(ports)).toEqual(new Set([8443]));
    expect(result.link).toMatchObject({ host: "wired", rssi: -51, rtt_ms_max: 4 });
    expect(result.link!.samples).toBeGreaterThan(0);
    expect(JSON.stringify(result.link)).not.toContain("8443");
  });

  it.each([
    ["fail", [[]], MAIN_SHA],
  ])("completes with conclusion failure and exit 1 for %s", async (_name, scripts) => {
    const t = setup(scripts as string[][]);
    await main(["start", ...t.flags], t.deps);
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild()], t.deps)).toBe(1);
    expect(t.reqs[1]!.body).toMatchObject({ conclusion: "failure", output: { title: "hil: fail" } });
  });

  it("completes failure for absent and bricked", async () => {
    const a = setup([]);
    a.deps.listPorts = () => [];
    await main(["start", ...a.flags], a.deps);
    expect(await main(["run", ...a.flags, "--build-dir", makeBuild()], a.deps)).toBe(1);
    expect(a.reqs[1]!.body).toMatchObject({ conclusion: "failure", output: { title: "hil: absent" } });
    const b = setup([]);
    b.flasher.chip = [false, false];
    await main(["start", ...b.flags], b.deps);
    expect(await main(["run", ...b.flags, "--build-dir", makeBuild()], b.deps)).toBe(1);
    expect(b.reqs[1]!.body).toMatchObject({ conclusion: "failure", output: { title: "hil: bricked" } });
  });

  it("a soak run is kind soak and flashes nothing; --check-name renames the check", async () => {
    const t = setup([], { GITHUB_EVENT_NAME: "schedule" }, [[status(MAIN_SHA)]]);
    await main(["start", ...t.flags, "--check-name", "hil-x"], t.deps);
    expect(t.reqs[0]!.body.name).toBe("hil-x");
    expect(await main(["run", ...t.flags], t.deps)).toBe(0);
    expect(JSON.parse(t.reqs[1]!.body.output.text).kind).toBe("soak");
    expect(t.flasher.calls).toEqual([]);
  });

  it("--build-failed posts one failed 'build' test naming the run's URL", async () => {
    const t = setup([], {}, [[status(MAIN_SHA)]]);
    await main(["start", ...t.flags], t.deps);
    expect(await main(["run", ...t.flags, "--build-failed"], t.deps)).toBe(1);
    const r = JSON.parse(t.reqs[1]!.body.output.text) as HilResult;
    expect(r.tests).toHaveLength(1);
    expect(r.tests[0]!.message).toContain("https://github.com/o/r/actions/runs/77");
  });

  it("an error in the run still completes the check, as a failed 'harness' test", async () => {
    const t = setup([bootLines(SHA)]);
    t.flasher.throwOnFlash = true;
    await main(["start", ...t.flags], t.deps);
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild()], t.deps)).toBe(1);
    expect(t.reqs[1]!.body.conclusion).toBe("failure");
    expect(JSON.parse(t.reqs[1]!.body.output.text).tests[0]).toMatchObject({ name: "harness", message: "docker exploded" });
  });

  it("run creates the check itself when 'start' left no state", async () => {
    const t = setup([bootLines(SHA)]);
    await main(["run", ...t.flags, "--build-dir", makeBuild()], t.deps);
    expect(t.reqs.map((r) => r.method)).toEqual(["POST", "PATCH"]);
  });
});

describe("complete-failed (AC-11, spec 258)", () => {
  const resultPath = (t: { dir: string }) => join(t.dir, "hil-result.json");
  const statePath = (t: { dir: string }) => join(t.dir, "check-run.json");
  const tellsHarness = (t: ReturnType<typeof setup>, i: number) => JSON.parse(t.reqs[i]!.body.output.text) as HilResult;

  it("after a completed run the state is marked and complete-failed sends nothing", async () => {
    const t = setup([bootLines(SHA)]);
    await main(["start", ...t.flags], t.deps);
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps)).toBe(0);
    expect(JSON.parse(readFileSync(statePath(t), "utf8"))).toEqual({ id: 4242, name: "hil", sha: SHA, completed: true });
    const before = t.reqs.length;
    const file = readFileSync(resultPath(t), "utf8");
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(0);
    expect(t.reqs).toHaveLength(before);
    expect(readFileSync(resultPath(t), "utf8")).toBe(file);
  });
  it("a run whose PATCH fails four times exits 1 and leaves the state unmarked; complete-failed then completes from the file", async () => {
    const t = setup([bootLines(SHA)]);
    await main(["start", ...t.flags], t.deps);
    t.patches.push(503, 503, 503, 503);
    expect(await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps)).toBe(1);
    expect(t.sleeps).toEqual([5000, 15000, 45000]);
    expect(t.out.at(-1)).toMatch(/^hil: the check run was not completed: PATCH \/check-runs\/4242: 503 nope/);
    expect(JSON.parse(readFileSync(statePath(t), "utf8")).completed).toBeUndefined();
    const file = readFileSync(resultPath(t), "utf8");
    const before = t.reqs.length;
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(0);
    expect(t.reqs).toHaveLength(before + 1);
    const patch = t.reqs.at(-1)!;
    expect(patch.method).toBe("PATCH");
    expect(patch.body.output.text).toBe(file);
    expect(patch.body.conclusion).toBe(JSON.parse(file).outcome === "pass" ? "success" : "failure");
    expect(JSON.parse(readFileSync(statePath(t), "utf8")).completed).toBe(true);
    expect(t.out.at(-1)).toBe(`hil: ${JSON.parse(file).outcome} (completed by the last step)`);
  });
  it.each([
    ["missing", undefined, "the harness wrote no hil-result.json"],
    ["not JSON", "not json", "hil-result.json is not a valid result: "],
    ["invalid", "{}", "hil-result.json is not a valid result: "],
  ])("a %s result file gives the harness failure and exit 1", async (_n, content, message) => {
    const t = setup([]);
    await main(["start", ...t.flags], t.deps);
    if (content !== undefined) writeFileSync(resultPath(t), content);
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(1);
    expect(t.reqs[1]!.body).toMatchObject({ conclusion: "failure", output: { title: "hil: fail" } });
    const r = tellsHarness(t, 1);
    expect(schemaErrors(r)).toBeNull();
    expect(r.tests[0]!.name).toBe("harness");
    expect(r.tests[0]!.message!.startsWith(message)).toBe(true);
    expect(readFileSync(resultPath(t), "utf8")).toBe(t.reqs[1]!.body.output.text);
    expect(JSON.parse(readFileSync(statePath(t), "utf8")).completed).toBe(true);
  });
  it("completes the check it creates when there is no state file", async () => {
    const t = setup([]);
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(1);
    expect(t.reqs.map((r) => r.method)).toEqual(["POST", "PATCH"]);
  });
  it("a 422 on the file's result is followed by a PATCH of the harness failure naming it", async () => {
    const t = setup([bootLines(SHA)]);
    await main(["start", ...t.flags], t.deps);
    t.patches.push(503, 503, 503, 503);
    await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps);
    t.patches.push(422);
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(1);
    const r = tellsHarness(t, t.reqs.length - 1);
    expect(r.tests[0]!.message).toBe("GitHub refused the result: 422 nope");
    expect(JSON.parse(readFileSync(statePath(t), "utf8")).completed).toBe(true);
  });
  it("a refusal of the harness failure too exits 1 with the state unmarked", async () => {
    const t = setup([]);
    await main(["start", ...t.flags], t.deps);
    writeFileSync(resultPath(t), JSON.stringify({ ...JSON.parse(JSON.stringify(tellsHarnessSample(t))) }));
    t.patches.push(422, 422);
    expect(await main(["complete-failed", ...t.flags], t.deps)).toBe(1);
    expect(t.out.at(-1)).toMatch(/^hil: the check run was not completed: /);
    expect(JSON.parse(readFileSync(statePath(t), "utf8")).completed).toBeUndefined();
  });
  it("a result over GitHub's limit is posted cut, equal to the file", async () => {
    const t = setup([bootLines(SHA)]);
    t.deps.hardware.serial = new FakeSerial(t.clock, [[...bootLines(SHA), ...Array.from({ length: 800 }, () => "\u001b[0;32m".repeat(10) + "x".repeat(10))]]);
    await main(["start", ...t.flags], t.deps);
    await main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps);
    const text: string = t.reqs[1]!.body.output.text;
    expect(text.length).toBeLessThanOrEqual(65535);
    expect(text).toBe(readFileSync(resultPath(t), "utf8"));
    expect(schemaErrors(JSON.parse(text))).toBeNull();
  });
});

function tellsHarnessSample(t: { dir: string }): HilResult {
  return {
    outcome: "fail", kind: "pr", sha: SHA, run_id: 77,
    board: { status: "ok", firmware_sha: null, uptime_s: null, resets: null, free_heap: null, free_psram: null },
    tests: [{ name: "x", status: "fail", duration_ms: 0, message: "m" }], reason: "m", log: t.dir ? "" : "",
  };
}

describe("restore (AC-13)", () => {
  it("flashes the last-good image, prints the banner's commit and exits 0", async () => {
    const t = setup([[banner(MAIN_SHA)]]);
    storeLastGood(join(t.dir, "cache"), makeBuild(), MAIN_SHA);
    expect(await main(["restore"], t.deps)).toBe(0);
    expect(t.out).toEqual([`restored: ${MAIN_SHA}`]);
    expect(t.flasher.calls).toHaveLength(1);
    expect(t.flasher.calls[0]).toMatch(/last-good$/);
  });
  it("exits 1 with one line for no last-good image, no port, a failed flash and no banner", async () => {
    const none = setup([]);
    expect(await main(["restore"], none.deps)).toBe(1);
    expect(none.out).toHaveLength(1);
    expect(none.out[0]).toMatch(/no last-good image/);

    const noPort = setup([]);
    storeLastGood(join(noPort.dir, "cache"), makeBuild(), MAIN_SHA);
    noPort.deps.listPorts = () => [];
    expect(await main(["restore"], noPort.deps)).toBe(1);
    expect(noPort.out[0]).toMatch(/no port/);

    const badFlash = setup([]);
    storeLastGood(join(badFlash.dir, "cache"), makeBuild(), MAIN_SHA);
    badFlash.flasher.flashes = [false];
    expect(await main(["restore"], badFlash.deps)).toBe(1);
    expect(badFlash.out[0]).toMatch(/flash failed/);

    const silent = setup([[]]);
    storeLastGood(join(silent.dir, "cache"), makeBuild(), MAIN_SHA);
    expect(await main(["restore"], silent.deps)).toBe(1);
    expect(silent.out).toHaveLength(1);
    expect(silent.out[0]).toMatch(/no boot banner/);
  });
});

describe("the count and the lock of restore and net-config (spec 255 AC-3)", () => {
  const L = MAIN_SHA;
  const line = (sha: string, resets: number) => `${status(sha, 700)}`.replace("resets=0", `resets=${resets}`);
  const cacheOf = (t: { dir: string }) => join(t.dir, "cache");
  const counted = (t: { dir: string }): Count | null => {
    const c = readCount(cacheOf(t));
    return c.state === "ok" ? c.count : null;
  };
  const hold = (t: { dir: string; clock: FakeClock }) => {
    mkdirSync(cacheOf(t), { recursive: true });
    writeFileSync(join(cacheOf(t), "board.lock"), JSON.stringify({ pid: 4242, at: t.clock.now() }));
  };

  it("restore takes the lock, reads the board, then flashes, and releases the lock", async () => {
    const t = setup([[banner(L)]], {}, [[line(L, 2)]]);
    storeLastGood(cacheOf(t), makeBuild(), L);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    const real = t.flasher.flash.bind(t.flasher);
    let lockedAtFlash = false;
    t.flasher.flash = async (...a: Parameters<typeof real>) => {
      lockedAtFlash = existsSync(join(cacheOf(t), "board.lock"));
      return real(...a);
    };
    expect(await main(["restore"], t.deps)).toBe(0);
    expect(t.flasher.order).toEqual(["open:passive", "flash", "open:reset"]);
    expect(lockedAtFlash).toBe(true);
    expect(existsSync(join(cacheOf(t), "board.lock"))).toBe(false);
    expect(t.out).toEqual([`restored: ${L}`]);
    expect(counted(t)).toEqual({ sha: L, carried: 3, seen: 0, open: true });
  });

  it("restore closes the count with -1 when no line arrives, and creates the count when none exists", async () => {
    const t = setup([[banner(L)]]);
    storeLastGood(cacheOf(t), makeBuild(), L);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    expect(await main(["restore"], t.deps)).toBe(0);
    expect(counted(t)).toEqual({ sha: L, carried: -1, seen: 0, open: true });
    const fresh = setup([[banner(L)]]);
    storeLastGood(cacheOf(fresh), makeBuild(), L);
    expect(await main(["restore"], fresh.deps)).toBe(0);
    expect(counted(fresh)).toEqual({ sha: L, carried: 0, seen: 0, open: true });
  });

  it("restore leaves the count closed when the flash fails", async () => {
    const t = setup([], {}, [[line(L, 2)]]);
    storeLastGood(cacheOf(t), makeBuild(), L);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    t.flasher.flashes = [false];
    expect(await main(["restore"], t.deps)).toBe(1);
    expect(counted(t)).toEqual({ sha: L, carried: 3, seen: 2, open: false });
  });

  it("restore exits 1 with one line, flashing nothing, when the lock is not free", async () => {
    const t = setup([[banner(L)]]);
    storeLastGood(cacheOf(t), makeBuild(), L);
    hold(t);
    expect(await main(["restore"], t.deps)).toBe(1);
    expect(t.out).toHaveLength(1);
    expect(t.out[0]).toMatch(/board lock/);
    expect(t.flasher.order).toEqual([]);
    expect(existsSync(join(cacheOf(t), "board.lock"))).toBe(true);
  });

  const netArgs = (build: string, ca: string) => ["net-config", "--", "--url", "wss://dev:1/x", "--ca", ca, "--build-dir", build];
  const ca = () => netFile("-----BEGIN X-----\nca\n-----END X-----\n");

  it("net-config with a carried count reads first, keeping the count open for the same image", async () => {
    const t = setup([], {}, [[line(L, 2)]]);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    const write = t.flasher.writeImage.bind(t.flasher);
    let lockedAtWrite = false;
    t.flasher.writeImage = async (...args: Parameters<typeof write>) => {
      lockedAtWrite = existsSync(join(cacheOf(t), "board.lock"));
      expect(counted(t)).toEqual({ sha: L, carried: 3, seen: 0, open: true });
      return write(...args);
    };
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(0);
    expect(lockedAtWrite).toBe(true);
    expect(t.flasher.order).toEqual(["open:passive", "write"]);
    expect(counted(t)).toEqual({ sha: L, carried: 3, seen: 0, open: true });
    expect(existsSync(join(cacheOf(t), "board.lock"))).toBe(false);
  });

  it("net-config closes the count with -1 when no line arrives", async () => {
    const t = setup([]);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(0);
    expect(counted(t)).toEqual({ sha: L, carried: -1, seen: 0, open: false });
  });

  it("net-config with the lock held exits 1 with one line and writes nothing", async () => {
    const t = setup([]);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    hold(t);
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(1);
    expect(t.out).toHaveLength(1);
    expect(t.flasher.order).toEqual([]);
    expect(counted(t)).toEqual({ sha: L, carried: 1, seen: 0, open: true });
  });

  it("net-config leaves the count as the before read left it when preparation fails", async () => {
    const t = setup([], {}, [[line(L, 2)]]);
    writeCount(cacheOf(t), { sha: L, carried: 1, seen: 0, open: true });
    t.deps.nvs = { generate: async () => ({ ok: false, output: "generator failed" }) };
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(1);
    expect(t.flasher.order).toEqual(["open:passive"]);
    expect(counted(t)).toEqual({ sha: L, carried: 1, seen: 2, open: true });
    expect(existsSync(join(cacheOf(t), "board.lock"))).toBe(false);
  });

  it("net-config never reads or closes a count that appeared after it took the no-cache path without a lock", async () => {
    const t = setup([]);
    const appeared: Count = { sha: L, carried: 3, seen: 2, open: true };
    const generator = t.deps.nvs!;
    t.deps.nvs = { generate: async (...args) => {
      writeCount(cacheOf(t), appeared);
      return generator.generate(...args);
    } };
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(0);
    expect(counted(t)).toEqual(appeared);
    expect(t.flasher.order).toEqual(["write"]);
  });

  it("net-config without a carried count takes no lock and opens no serial session", async () => {
    const t = setup([]);
    hold(t);
    expect(await main(netArgs(makeBuild(), ca()), t.deps)).toBe(0);
    expect(t.flasher.order).toEqual(["write"]);
    expect(t.serial.opens).toEqual([]);
  });
});

describe("the evidence file (spec 478)", () => {
  const MAC = "aa:bb:cc:dd:ee:ff";
  const run = (t: ReturnType<typeof setup>, extra: string[] = []) => main(["run", ...t.flags, "--build-dir", makeBuild(), "--relay-stub", "stub", ...extra], t.deps);
  const staged = (t: { dir: string }): string[] => readdirSync(t.dir).filter((f) => f.endsWith(".tmp"));

  it.each([
    ["plain", (i: number) => `x${i}`.padEnd(250, "x")],
    ["escaping-heavy", (i: number) => `e${i} ${'"\\'.repeat(120)}`],
  ])("writes the whole console beside a cut result and keeps the check text equal to the result (%s)", async (_n, make) => {
    const noise = Array.from({ length: 400 }, (_, i) => `NOISE-${i} ${make(i)}`);
    const t = setup([["EARLY-MARK", ...noise, ...bootLines(SHA)]]);
    expect(await run(t)).toBe(0);
    const evidence = readFileSync(t.evidence, "utf8");
    expect(evidence).toContain(`sha: ${SHA}\nrun_id: 77\nkind: pr`);
    expect(evidence).toContain("EARLY-MARK");
    for (let i = 0; i < 400; i++) expect(evidence).toContain(`NOISE-${i} `);
    const file = readFileSync(join(t.dir, "hil-result.json"), "utf8");
    const result = JSON.parse(file) as HilResult;
    expect(schemaErrors(result)).toBeNull();
    expect(result.log).not.toContain("NOISE-200 ");
    expect(file).not.toContain("NOISE-200 ");
    const text = t.reqs.at(-1)!.body.output.text as string;
    expect(text).toBe(file);
    expect(text.length).toBeLessThanOrEqual(OUTPUT_LIMIT);
    expect(t.out).toEqual(["hil: pass"]);
    expect(staged(t)).toEqual([]);
  });

  it.each(["pass", "handled-failure"])("publishes no secret, address, MAC or dump data, and keeps the time evidence (%s)", async (path) => {
    const lines = bootLines(SHA);
    const at = lines.findLastIndex((l) => l.startsWith("panelator portal state=up"));
    lines.splice(at + 1, 0, `panelator note ${PORTAL_PASSWORD} ${NET.psk} ${NET.host} ${MAC} panelator frame-dump id=x data=private`);
    const t = setup([lines]);
    if (path === "handled-failure") t.deps.commands = new FakeNm({ device: true, portalError: `activation failed ${NET.ssid} ${MAC}` }).run;
    await run(t);
    const evidence = readFileSync(t.evidence, "utf8");
    const published = JSON.stringify({ evidence, file: readFileSync(join(t.dir, "hil-result.json"), "utf8"), out: t.out, checks: t.reqs });
    for (const bad of [PORTAL_PASSWORD, NET.psk, NET.ssid, NET.host, MAC, "data="]) expect(published).not.toContain(bad);
    expect(evidence).toContain("panelator time unix_ms=");
    expect(evidence).toContain('"event":"time"');
    expect(t.out).toHaveLength(1);
    expect(t.out[0]).toMatch(/^hil: /);
    expect(staged(t)).toEqual([]);
  });

  it("removes a stale file before anything can fail, and writes the current identity on an early handled end", async () => {
    const bad = setup([bootLines(SHA)]);
    writeFileSync(bad.evidence, "STALE");
    expect(await main(["run", ...bad.flags, "--mode", "nope"], bad.deps)).toBe(2);
    expect(existsSync(bad.evidence)).toBe(false);

    const noCheck = setup([bootLines(SHA)]);
    noCheck.deps.fetch = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
    writeFileSync(noCheck.evidence, "STALE");
    await run(noCheck).catch(() => undefined);
    expect(existsSync(noCheck.evidence)).toBe(false);

    const noPort = setup([]);
    noPort.deps.listPorts = () => [];
    writeFileSync(noPort.evidence, "STALE");
    await run(noPort);
    expect(readFileSync(noPort.evidence, "utf8")).toContain(`sha: ${SHA}\nrun_id: 77\nkind: pr`);
    expect(readFileSync(noPort.evidence, "utf8")).not.toContain("STALE");
    expect(readFileSync(noPort.evidence, "utf8")).toContain("(no board text was read in this run)");

    const buildFailed = setup([], {}, [[status(MAIN_SHA)]]);
    writeFileSync(buildFailed.evidence, "STALE");
    expect(await main(["run", ...buildFailed.flags, "--build-failed"], buildFailed.deps)).toBe(1);
    expect(readFileSync(buildFailed.evidence, "utf8")).toContain("run_id: 77");
    expect(readFileSync(buildFailed.evidence, "utf8")).not.toContain("STALE");
  });

  it("an evidence path that cannot be written ends the run as a failed harness test, with no file and a free lock", async () => {
    const t = setup([bootLines(SHA)]);
    const path = join(t.dir, "missing", "hil-console.log");
    const flags = t.flags.map((f) => (f === t.evidence ? path : f));
    expect(await main(["run", ...flags, "--build-dir", makeBuild(), "--relay-stub", "stub"], t.deps)).toBe(1);
    const result = JSON.parse(readFileSync(join(t.dir, "hil-result.json"), "utf8")) as HilResult;
    expect(result.tests).toMatchObject([{ name: "harness", status: "fail" }]);
    expect(result.tests[0]!.message).toContain("could not be written");
    expect(existsSync(path)).toBe(false);
    expect(existsSync(`${path}.tmp`)).toBe(false);
    expect(existsSync(join(t.dir, "cache", "board.lock"))).toBe(false);
    for (const bad of [PORTAL_PASSWORD, NET.psk, NET.ssid, NET.host]) expect(JSON.stringify(t.reqs)).not.toContain(bad);
  });

  it("complete-failed leaves a finalized file byte-identical, and creates none", async () => {
    const done = setup([bootLines(SHA)]);
    await main(["start", ...done.flags], done.deps);
    expect(await run(done)).toBe(0);
    const kept = readFileSync(done.evidence, "utf8");
    expect(await main(["complete-failed", ...done.flags], done.deps)).toBe(0);
    expect(readFileSync(done.evidence, "utf8")).toBe(kept);

    const patchFailed = setup([bootLines(SHA)]);
    await main(["start", ...patchFailed.flags], patchFailed.deps);
    patchFailed.patches.push(503, 503, 503, 503);
    await run(patchFailed);
    const keptToo = readFileSync(patchFailed.evidence, "utf8");
    expect(await main(["complete-failed", ...patchFailed.flags], patchFailed.deps)).toBe(0);
    expect(readFileSync(patchFailed.evidence, "utf8")).toBe(keptToo);

    const none = setup([]);
    await main(["start", ...none.flags], none.deps);
    expect(await main(["complete-failed", ...none.flags], none.deps)).toBe(1);
    expect(existsSync(none.evidence)).toBe(false);
  });
});

// Spec 513 AC-1, AC-2, AC-5: the check run's external_id and the command that completes an abandoned one.
interface AbReq { method: string; url: string; body: any }
type AbRun = { id: number; name: string; status: string; external_id?: string | null };
const abDirs: string[] = [];
afterEach(() => { for (const d of abDirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function abSetup(pages: AbRun[][] = [], env: Record<string, string> = {}, opts: { readFails?: boolean; patches?: Array<number> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hil-abandoned-"));
  abDirs.push(dir);
  const reqs: AbReq[] = [];
  const out: string[] = [];
  const total = pages.flat().length;
  const patches = [...(opts.patches ?? [])];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    reqs.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (init.method === "GET") {
      if (opts.readFails) return new Response("boom", { status: 500 });
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      return new Response(JSON.stringify({ total_count: total, check_runs: pages[page - 1] ?? [] }), { status: 200 });
    }
    if (init.method === "PATCH" && patches.length > 0) return new Response("nope", { status: patches.shift()! });
    return new Response(JSON.stringify({ id: 4242 }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps: CliDeps = {
    env: { GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "tok", GITHUB_RUN_ID: "77", GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge", ...env },
    fetch: fakeFetch, hardware: {} as CliDeps["hardware"], clock: new FakeClock(), out: (l) => out.push(l),
  };
  return { dir, deps, reqs, out };
}

describe("the check run carries its workflow run's id (spec 513 AC-1)", () => {
  it("sends external_id as a string beside details_url", async () => {
    const t = abSetup([], { GITHUB_SERVER_URL: "https://github.com" });
    const state = join(t.dir, "s.json");
    expect(await main(["start", "--sha", SHA, "--state", state], t.deps)).toBe(0);
    expect(t.reqs[0]!.body).toMatchObject({ name: "hil", head_sha: SHA, status: "in_progress", external_id: "77", details_url: "https://github.com/o/r/actions/runs/77" });
  });
  it.each(["", undefined])("leaves it out when GITHUB_RUN_ID is %j", async (v) => {
    const t = abSetup([], { GITHUB_RUN_ID: v as string });
    expect(await main(["start", "--sha", SHA, "--state", join(t.dir, "s.json")], t.deps)).toBe(0);
    expect(t.reqs[0]!.body).not.toHaveProperty("external_id");
  });
  it("complete-failed without a state file creates the check with it", async () => {
    const t = abSetup();
    await main(["complete-failed", "--sha", SHA, "--state", join(t.dir, "s.json"), "--result", join(t.dir, "r.json")], t.deps);
    expect(t.reqs[0]!.body.external_id).toBe("77");
  });
});

describe("complete-abandoned (spec 513 AC-2, AC-5)", () => {
  const args = (dir: string) => ["complete-abandoned", "--sha", SHA, "--board-result", "cancelled", "--state", join(dir, "s.json"), "--result", join(dir, "r.json")];
  const mixed: AbRun[][] = [
    [
      { id: 1, name: "hil", status: "in_progress", external_id: "77" },
      { id: 2, name: "hil", status: "in_progress", external_id: "78" },
      { id: 3, name: "hil", status: "in_progress" },
      { id: 4, name: "hil", status: "completed", external_id: "77" },
    ],
    [
      { id: 5, name: "hil-aot", status: "queued", external_id: "77" },
      { id: 6, name: "build", status: "in_progress", external_id: "77" },
      { id: 7, name: "hilton", status: "in_progress", external_id: "77" },
    ],
  ];

  it("reads every page and completes only this run's open HIL check runs, in order", async () => {
    const t = abSetup(mixed);
    expect(await main(args(t.dir), t.deps)).toBe(0);
    const gets = t.reqs.filter((r) => r.method === "GET");
    expect(gets).toHaveLength(2);
    expect(gets[0]!.url).toContain(`/repos/o/r/commits/${SHA}/check-runs?filter=all&per_page=100`);
    const patches = t.reqs.filter((r) => r.method === "PATCH");
    expect(patches.map((p) => p.url.split("/").pop())).toEqual(["1", "5"]);
    expect(t.out).toEqual(["hil: completed abandoned check run 1 (hil)", "hil: completed abandoned check run 5 (hil-aot)"]);
    expect(t.reqs.some((r) => r.method === "POST")).toBe(false);
    expect(existsSync(join(t.dir, "s.json"))).toBe(false);
    expect(existsSync(join(t.dir, "r.json"))).toBe(false);
  });

  it("posts a valid harness failure", async () => {
    const t = abSetup(mixed);
    await main(args(t.dir), t.deps);
    const body = t.reqs.find((r) => r.method === "PATCH")!.body;
    expect(body).toMatchObject({ status: "completed", conclusion: "failure", output: { title: "hil: fail" } });
    const result = JSON.parse(body.output.text);
    expect(schemaErrors(result)).toBeNull();
    expect(result).toMatchObject({ outcome: "fail", sha: SHA, run_id: 77 });
    expect(result.tests).toHaveLength(1);
    expect(result.tests[0]).toMatchObject({ name: "harness", status: "fail" });
    expect(result.tests[0].message).toBe("the board job ended (cancelled) without completing this check run: its runner stopped or lost the job");
  });

  it("says so when none is left", async () => {
    const t = abSetup([[{ id: 4, name: "hil", status: "completed", external_id: "77" }]]);
    expect(await main(args(t.dir), t.deps)).toBe(0);
    expect(t.out).toEqual(["hil: no check run of this workflow run was left in progress"]);
    expect(t.reqs.some((r) => r.method === "PATCH")).toBe(false);
  });

  it.each(["", undefined])("exits 2 with no request when GITHUB_RUN_ID is %j", async (v) => {
    const t = abSetup(mixed, { GITHUB_RUN_ID: v as string });
    expect(await main(args(t.dir), t.deps)).toBe(2);
    expect(t.out).toEqual(["GITHUB_RUN_ID is not set"]);
    expect(t.reqs).toHaveLength(0);
  });

  it("exits 1 when the read fails", async () => {
    const t = abSetup(mixed, {}, { readFails: true });
    expect(await main(args(t.dir), t.deps)).toBe(1);
    expect(t.out[0]).toMatch(new RegExp(`^hil: the check runs of ${SHA} could not be read: GET .*500`));
    expect(t.reqs.some((r) => r.method === "PATCH")).toBe(false);
  });

  it("goes on after a completion that failed, and exits 1", async () => {
    const t = abSetup(mixed, {}, { patches: [403] });
    expect(await main(args(t.dir), t.deps)).toBe(1);
    expect(t.out[0]).toMatch(/^hil: check run 1 was not completed: PATCH .*403/);
    expect(t.out[1]).toBe("hil: completed abandoned check run 5 (hil-aot)");
  });
});
