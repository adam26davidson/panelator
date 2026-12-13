// The three time tests (spec 247 AC-12) on a scripted serial line with a fake rig: each pass, each failure message, each skip.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { parseStatus, parseTime, parseTz } from "../src/lines.ts";
import { serveArgs } from "../src/relay-stub.ts";
import type { SerialSession } from "../src/serial.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { hostClock, notAfterMs, transitionRule } from "../src/suite/time.ts";
import { bootLines, config, FakeClock, FakeRelay, FakeSerial, HOST_MS, NET, netStatus, networkLines, NOT_AFTER_MS, SERVER_PEM, SHA, TRANSITION_S } from "./fakes.ts";

const NAMES = ["time-set", "time-rule", "time-cert-dates"];
const boot = () => [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA)];

beforeEach(() => {
  hostClock.now = () => HOST_MS;
});

async function run(lines: string[], o: { relay?: FakeRelay; failWrite?: boolean; tolerance_s?: number; noReset?: boolean } = {}) {
  const relay = o.relay ?? new FakeRelay();
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  let current = await serial.open("p", { reset: true });
  const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
  const reopen = async (): Promise<void> => {
    current = await serial.open("p", { reset: true, again: true });
  };
  const writes: string[] = [];
  const writeNetwork = async (): Promise<void> => {
    writes.push("write");
    if (o.failWrite) throw new Error("writing the network configuration failed");
    await reopen();
  };
  const cfg = o.tolerance_s === undefined ? config : { ...config, expected: { ...config.expected, time: { ...config.expected.time, tolerance_s: o.tolerance_s } } };
  const board = new LiveBoard(session, clock, new Log(), SHA, cfg, "interp", o.noReset ? undefined : reopen, {
    holdBoot: (ms: number) => current.holdBoot!(ms),
    writeNetwork,
  });
  const certDir = mkdtempSync(join(tmpdir(), "hil-time-"));
  writeFileSync(join(certDir, "server.pem"), SERVER_PEM);
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (opts) => relay.start(opts),
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir,
    impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  if (process.env.DEBUG_TIME) for (const n of NAMES) console.error(n, JSON.stringify(outcomes[n]).slice(0, 300));
  return { outcomes, relay, serial, writes, board };
}
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
/** The healthy script with the nth line that matches replaced, or removed with null. */
const edit = (find: RegExp, to: string | null, nth = 0) => {
  const lines = boot();
  const found = lines.map((l, i) => (find.test(l) ? i : -1)).filter((i) => i >= 0);
  const at = found.at(nth)!;
  if (to === null) lines.splice(at, 1);
  else lines[at] = to;
  return lines;
};
const clockStatus = (up: number, unixS: number, offset: number, clock = "set") =>
  `${netStatus(SHA, up, { screen: "config", pushes: 1 })} clock=${clock} unix_s=${unixS} utc_offset_s=${offset}`;

describe("the three time tests (spec 247 AC-12)", () => {
  it("run after reset-button, in order, and pass on a healthy board", async () => {
    expect(suite.map((t) => t.name).slice(-4)).toEqual(["reset-button", ...NAMES]);
    const { outcomes, relay, writes } = await run(boot());
    expect(statuses(outcomes)).toEqual(["pass", "pass", "pass"]);
    const args = relay.stubs.slice(-5).map((s) => serveArgs(s.options).join(" "));
    expect(args.every((a) => a.includes("--down-rate 0") && a.includes("--time"))).toBe(true);
    expect(args[0]).toContain("--push-screen");
    expect(args[0]).toContain("--time-zone Asia/Kolkata --time-rule IST-5:30");
    expect(args[1]).toContain(`--time-zone Etc/Panelator-Test --time-rule ${transitionRule(TRANSITION_S)}`);
    expect(args[2]).toContain(`--time-start-ms ${NOT_AFTER_MS + 86_400_000}`);
    expect(args[2]).toContain("--time-zone UTC --time-rule UTC0");
    expect(args[3]).not.toContain("--time-start-ms");
    expect(args[4]).not.toContain("--time-start-ms");
    // The network is written for claim-claimed, time-set and, at the end, whatever happened.
    expect(writes).toHaveLength(3);
  });

  it("skips each test whose start did not succeed, with a message", async () => {
    const { outcomes } = await run(edit(/reset source=button/, null));
    expect(outcomes["reset-button"]!.status).toBe("fail");
    let before = "reset-button";
    for (const name of NAMES) {
      expect(outcomes[name]).toEqual({ status: "skip", message: `${before} did not pass` });
      before = name;
    }
    const second = await run(edit(/tz source=relay state=stored zone=Asia/, null));
    expect(second.outcomes["time-set"]!.status).toBe("fail");
    expect(second.outcomes["time-rule"]).toEqual({ status: "skip", message: "time-set did not pass" });
    expect(second.outcomes["time-cert-dates"]).toEqual({ status: "skip", message: "time-rule did not pass" });
  });

  it("time-set fails with the lines seen and the stub's events", async () => {
    const r = await run(edit(/tz source=relay state=stored zone=Asia/, "panelator tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=0"));
    expect(r.outcomes["time-set"]).toMatchObject(failing("not state=stored zone=Asia/Kolkata utc_offset_s=19800"));
    expect(r.outcomes["time-set"]).toMatchObject(failing("lines:"));
    expect(r.outcomes["time-set"]).toMatchObject(failing("stub events:"));
  });

  it("time-set passes when the board already held the screen and the rule, and says unchanged", async () => {
    const lines = edit(/screen source=push state=applied/, "panelator screen source=push state=unchanged sha256=00", -1)
      .map((l) => l.replace(/tz source=relay state=stored zone=Asia/, "tz source=relay state=unchanged zone=Asia"));
    expect((await run(lines)).outcomes["time-set"]!.status).toBe("pass");
  });

  it("time-set fails when the boot after the wipe did not say state=none, or the clock screen does not run", async () => {
    const none = /tz source=boot state=none/;
    expect((await run(edit(none, "panelator tz source=boot state=loaded zone=X utc_offset_s=0", 0))).outcomes["time-set"]).toMatchObject(failing("not state=none"));
    expect((await run(edit(none, null, 0).filter((l) => !none.test(l)))).outcomes["time-set"]).toMatchObject(failing("no tz source=boot line"));
    expect((await run(edit(/placement scene=screen/, null, -1))).outcomes["time-set"]).toMatchObject(failing("no placement line scene=screen i=0"));
    expect((await run(edit(/screen source=push state=applied/, null, -1))).outcomes["time-set"]).toMatchObject(failing("no screen source=push state=applied"));
  });

  it("time-set fails with no time event, a time line that is not the event's or not first, and no tz line", async () => {
    const silent = new FakeRelay();
    silent.silent = ["time"];
    expect((await run(boot(), { relay: silent })).outcomes["time-set"]).toMatchObject(failing("printed no time event"));
    expect((await run(edit(/time unix_ms=\d+ zone=Asia/, `panelator time unix_ms=${HOST_MS + 1} zone=Asia/Kolkata first=1`))).outcomes["time-set"]).toMatchObject(failing("not the stub's unix_ms"));
    expect((await run(edit(/time unix_ms=\d+ zone=Asia/, `panelator time unix_ms=${HOST_MS} zone=Asia/Kolkata first=0`))).outcomes["time-set"]).toMatchObject(failing("not the stub's unix_ms"));
    expect((await run(edit(/time unix_ms=\d+ zone=Asia/, null))).outcomes["time-set"]).toMatchObject(failing("no time line for Asia/Kolkata"));
  });

  it("time-set fails when a status window says another clock, offset, screen or time, or the clock's calls do not rise", async () => {
    const at = (k: number) => [/unix_s=\d+ utc_offset_s=19800/, k] as const;
    const status = (over: string) => (l: string) => l.replace(/ clock=.*$/, over);
    const edited = (k: number, f: (l: string) => string) => {
      const lines = boot();
      const idx = lines.map((l, i) => (/clock=set unix_s=\d+ utc_offset_s=19800/.test(l) ? i : -1)).filter((i) => i >= 0)[k]!;
      lines[idx] = f(lines[idx]!);
      return lines;
    };
    void at;
    expect((await run(edited(2, status(" clock=unset unix_s=1 utc_offset_s=19800")))).outcomes["time-set"]).toMatchObject(failing("clock=unset, not set"));
    expect((await run(edited(2, status(" clock=set unix_s=1900000013 utc_offset_s=0")))).outcomes["time-set"]).toMatchObject(failing("utc_offset_s=0, not 19800"));
    expect((await run(edited(2, (l) => l.replace("screen=config", "screen=live")))).outcomes["time-set"]).toMatchObject(failing("screen=live, not config"));
    expect((await run(edited(2, status(" clock=set unix_s=1900001000 utc_offset_s=19800")))).outcomes["time-set"]).toMatchObject(failing("is not within"));
    expect((await run(edited(2, status(" clock=set unix_s=1900001000 utc_offset_s=19800")), { tolerance_s: 2000 })).outcomes["time-set"]!.status).toBe("pass");
    const slow = boot().map((l) => l.replace(/module=clock hz=1 calls=60 /, "module=clock hz=1 calls=50 "));
    expect((await run(slow)).outcomes["time-set"]).toMatchObject(failing("clock's calls rose by"));
    expect((await run(boot().filter((l) => !/module=clock hz=1 calls=60/.test(l)))).outcomes["time-set"]).toMatchObject(failing("no calls line for clock"));
  });

  it("time-set fails when the run cannot write the network", async () => {
    expect((await run(boot(), { failWrite: true })).outcomes["claim-claimed"]!.status).toBe("fail");
  });

  it("time-rule fails when the time is first, the tz line is wrong, or the offset does not follow the rule", async () => {
    const rule = /time unix_ms=\d+ zone=Etc/;
    expect((await run(edit(rule, `panelator time unix_ms=${HOST_MS} zone=Etc/Panelator-Test first=1`))).outcomes["time-rule"]).toMatchObject(failing("says first=1"));
    expect((await run(edit(/tz source=relay state=stored zone=Etc/, "panelator tz source=relay state=stored zone=Etc/Panelator-Test utc_offset_s=3600"))).outcomes["time-rule"]).toMatchObject(failing("not state=stored zone=Etc/Panelator-Test utc_offset_s=0"));
    expect((await run(edit(rule, null))).outcomes["time-rule"]).toMatchObject(failing("no time line for Etc/Panelator-Test"));
    expect((await run(edit(/unix_s=1900000055 utc_offset_s=0/, clockStatus(425, TRANSITION_S - 5, 3600)))).outcomes["time-rule"]).toMatchObject(failing("before the transition says utc_offset_s=3600, not 0"));
    expect((await run(edit(/unix_s=1900000065 utc_offset_s=3600/, clockStatus(435, TRANSITION_S + 5, 0)))).outcomes["time-rule"]).toMatchObject(failing("after the transition says utc_offset_s=0, not 3600"));
    const none = boot().filter((l) => !/unix_s=1900000055 |unix_s=1900000025 /.test(l));
    expect((await run(none)).outcomes["time-rule"]).toMatchObject(failing("no status line was read before the transition"));
  });

  it("time-rule fails when the reset does not load the rule or leaves the clock set", async () => {
    expect((await run(edit(/tz source=boot state=loaded/, "panelator tz source=boot state=none zone=- utc_offset_s=0"))).outcomes["time-rule"]).toMatchObject(failing("not state=loaded zone=Etc/Panelator-Test"));
    expect((await run(edit(/clock=unset/, clockStatus(5, 5, 0, "set")))).outcomes["time-rule"]).toMatchObject(failing("clock=set, not unset"));
    expect((await run(boot(), { noReset: true })).outcomes["time-set"]!.status).not.toBe("pass");
  });

  it("time-cert-dates fails when the first time is not first, the refusals are too few, the board connects, or the stub sees a hello", async () => {
    const past = /time unix_ms=\d+ zone=UTC first=1/;
    expect((await run(edit(past, `panelator time unix_ms=${NOT_AFTER_MS} zone=UTC first=1`))).outcomes["time-cert-dates"]).toMatchObject(failing("not first=1 with unix_ms from"));
    const twice = boot();
    const retries = twice.map((l, i) => (/error=cert/.test(l) ? i : -1)).filter((i) => i >= 0).slice(-3);
    expect((await run(twice.filter((_, i) => !retries.includes(i)))).outcomes["time-cert-dates"]).toMatchObject(failing("not 2"));
    const connecting = twice.slice();
    connecting.splice(retries[0]! + 1, 0, "panelator relay state=connected attempt=3 ms=900");
    expect((await run(connecting)).outcomes["time-cert-dates"]).toMatchObject(failing("connected with the clock past the certificate's dates"));
    const hello = new FakeRelay();
    const start = hello.start.bind(hello);
    hello.start = async (o) => {
      const stub = await start(o);
      if (o.time && o.timeStartMs === undefined) (stub.events() as { event: string }[]).push({ event: "hello" });
      return stub;
    };
    expect((await run(boot(), { relay: hello })).outcomes["time-cert-dates"]).toMatchObject(failing("reports a hello"));
  });

  it("time-cert-dates fails when the reset does not connect, takes another time, or the last restart does not connect", async () => {
    const lines = boot();
    const connected = lines.map((l, i) => (/relay state=connected attempt=1 ms=800/.test(l) ? i : -1)).filter((i) => i >= 0);
    // The first of these after time-rule is the past connection, the second the one after the reset.
    const afterReset = connected.at(-1)!;
    const lastConnected = lines.map((l, i) => (/relay state=connected attempt=1 ms=900/.test(l) ? i : -1)).filter((i) => i >= 0).at(-1)!;
    expect((await run(lines.filter((_, i) => i !== afterReset && i !== lastConnected))).outcomes["time-cert-dates"]).toMatchObject(failing("no relay state=connected line after the reset"));
    const host = lines.map((l, i) => (/time unix_ms=1900000000000 zone=UTC first=1/.test(l) ? i : -1)).filter((i) => i >= 0).at(-1)!;
    const wrong = lines.slice();
    wrong[host] = `panelator time unix_ms=${HOST_MS + 600_000} zone=UTC first=1`;
    expect((await run(wrong)).outcomes["time-cert-dates"]).toMatchObject(failing("not first=1 with the host's time"));
    const last = lines.map((l, i) => (/relay state=connected attempt=1 ms=900/.test(l) ? i : -1)).filter((i) => i >= 0).at(-1)!;
    expect((await run(lines.filter((_, i) => i !== last))).outcomes["time-cert-dates"]).toMatchObject(failing("no relay state=connected line with the clock inside"));
  });

  it("time-cert-dates reads notAfter from the certificate", () => {
    expect(notAfterMs(SERVER_PEM)).toBe(Date.parse("2036-12-10T13:57:55Z"));
  });
});

describe("the rule of time-rule (spec 247 AC-12)", () => {
  const at = (iso: string) => transitionRule(Date.parse(iso) / 1000);
  it("counts the day of the year from 0, with February 29 counted", () => {
    expect(at("2027-01-01T00:00:00Z")).toBe("<+00>0<+01>-1,0/00:00:00,182/0");
    expect(at("2027-12-31T23:59:59Z")).toBe("<+00>0<+01>-1,364/23:59:59,181/0");
    expect(at("2028-12-31T12:30:05Z")).toBe("<+00>0<+01>-1,365/12:30:05,182/0");
    expect(at("2028-03-01T00:00:00Z")).toBe("<+00>0<+01>-1,60/00:00:00,242/0");
    expect(at("2027-03-01T00:00:00Z")).toBe("<+00>0<+01>-1,59/00:00:00,241/0");
  });

  it("is a rule of at most 64 bytes in the grammar of spec 247 AC-4", () => {
    for (const iso of ["2027-01-01T00:00:00Z", "2028-12-31T23:59:59Z", "2027-07-04T09:08:07Z"]) {
      const rule = at(iso);
      expect(rule.length).toBeLessThanOrEqual(64);
      expect(rule).toMatch(/^<\+00>0<\+01>-1,\d{1,3}\/\d\d:\d\d:\d\d,\d{1,3}\/0$/);
    }
  });
});

describe("the time and tz lines (spec 247 AC-7, AC-8, AC-10)", () => {
  it("parses each form and refuses the others", () => {
    expect(parseTime("panelator time unix_ms=1798761600000 zone=Europe/Berlin first=1")).toEqual({ unix_ms: 1798761600000, zone: "Europe/Berlin", first: true });
    expect(parseTime("panelator time unix_ms=0 zone=UTC first=0")).toEqual({ unix_ms: 0, zone: "UTC", first: false });
    expect(parseTime("panelator time unix_ms=1 zone=UTC first=2")).toBeNull();
    for (const state of ["stored", "unchanged", "store-failed", "refused"]) {
      expect(parseTz(`panelator tz source=relay state=${state} zone=UTC utc_offset_s=-3600`)).toEqual({ source: "relay", state, zone: "UTC", utc_offset_s: -3600 });
    }
    for (const state of ["loaded", "none", "refused", "failed"]) expect(parseTz(`panelator tz source=boot state=${state} zone=- utc_offset_s=0`)).toMatchObject({ source: "boot", state, zone: "-" });
    expect(parseTz("panelator tz source=boot state=stored zone=UTC utc_offset_s=0")).toMatchObject({ state: "stored" });
    expect(parseTz("panelator tz source=other state=none zone=- utc_offset_s=0")).toBeNull();
    expect(parseTz("panelator tz source=boot state=bogus zone=- utc_offset_s=0")).toBeNull();
  });

  it("reads the clock fields of a status line, and none from an older one", () => {
    expect(parseStatus(`${netStatus(SHA, 5)} clock=set unix_s=1900000000 utc_offset_s=-18000`)).toMatchObject({ clock: "set", unix_s: 1900000000, utc_offset_s: -18000 });
    expect(parseStatus(`${netStatus(SHA, 5)} clock=unset unix_s=3 utc_offset_s=0`)).toMatchObject({ clock: "unset", unix_s: 3 });
    const older = parseStatus(netStatus(SHA, 5));
    expect(older).not.toHaveProperty("clock");
    expect(older).not.toHaveProperty("unix_s");
  });
});

describe("the stub's time options (spec 247 AC-11, AC-12)", () => {
  const base = { certDir: "/c", host: "h", port: 1, downRate: 0, downSize: 1 };
  it("passes each option and none by default", () => {
    expect(serveArgs(base)).not.toContain("--time");
    expect(serveArgs({ ...base, time: true }).slice(-1)).toEqual(["--time"]);
    expect(serveArgs({ ...base, time: true, timeStartMs: 5, timeZone: "UTC", timeRule: "UTC0" }).slice(-7)).toEqual(["--time", "--time-start-ms", "5", "--time-zone", "UTC", "--time-rule", "UTC0"]);
  });
});
