import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { parseStatus, parseTime, parseTz } from "../src/lines.ts";
import { serveArgs } from "../src/relay-stub.ts";
import type { SerialSession } from "../src/serial.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { notAfterMs, startOf, timeRule } from "../src/suite/time.ts";
import { banner, bootLines, config, FakeClock, FakeRelay, FakeSerial, HOST_MS, NET, network, networkLines, SERVER_CERT, screenNone, SHA, TIME_RULE_ZONE, timeLine, tzLine } from "./fakes.ts";

const NAMES = ["time-set", "time-rule", "time-cert-dates"];

/** The healthy script of the whole suite, with the time tests' parts replaced as asked. */
const boot = (over: Partial<ReturnType<typeof network>> = {}) => [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA, over)];

async function run(lines: string[], relay = new FakeRelay(), hideBanner = "", skew?: { test: string; ms: number }) {
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  serial.assetDumps = 2;
  let current = await serial.open("p", { reset: true });
  const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
  const reopen = async (): Promise<void> => {
    current = await serial.open("p", { reset: true, again: true });
  };
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", reopen, {
    writeLine: (l: string) => current.write!(l),
    holdBoot: (ms: number) => current.holdBoot!(ms),
    writeNetwork: async () => {
      await reopen();
    },
  });
  const starts: { options: Parameters<FakeRelay["start"]>[0]; lines: string[] }[] = [];
  const certDir = mkdtempSync(join(tmpdir(), "hil-time-"));
  writeFileSync(join(certDir, "server.pem"), SERVER_CERT);
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (o) => {
      starts.push({ options: o, lines: board.lines().slice() });
      return relay.start(o);
    },
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir,
    impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) {
    const all = board.lines.bind(board);
    if (test.name === hideBanner) board.lines = () => all().filter((l) => !/panelator boot /.test(l));
    // The harness reads the host's time twice in time-rule: the second reading, which sets T, is moved by `skew.ms`.
    let reads = 0;
    const real = Date.now.bind(Date);
    if (test.name === skew?.test) vi.spyOn(Date, "now").mockImplementation(() => real() + (++reads === 2 ? skew.ms : 0));
    try {
      outcomes[test.name] = await test.run(board);
    } finally {
      vi.restoreAllMocks();
    }
    board.lines = all;
  }
  return { outcomes, relay, board, starts };
}
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });

const edit = (key: "timeSet" | "timeRule" | "timeCert", find: RegExp, to: string | null, nth = 0) => {
  const lines = [...network(SHA)[key]];
  const at = lines.map((l, i) => (find.test(l) ? i : -1)).filter((i) => i >= 0)[nth]!;
  if (to === null) lines.splice(at, 1);
  else lines[at] = to;
  return boot({ [key]: lines });
};
const outcome = async (name: string, lines: string[], relay?: FakeRelay, hideBanner = "", skew?: { test: string; ms: number }) => (await run(lines, relay, hideBanner, skew)).outcomes[name]!;
/** The tail of time-rule's healthy script from its status line at `uptime` seconds on. */
const ruleFrom = (uptime: number) => {
  const all = network(SHA).timeRule;
  return all.slice(all.findIndex((l) => new RegExp(`^panelator status.*uptime_s=${uptime} `).test(l)));
};

describe("the three time tests (spec 247 AC-12)", () => {
  // The fake board's unix_s and the host's time that time-set compares it with (spec 247 AC-12)
  // must be one instant, so real time that passes while the suite runs cannot move them apart.
  // Only Date is faked: setTimeout and the other timers stay real.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(HOST_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("time-set passes when real time passes between building the fixture and the run", async () => {
    const lines = boot();
    await new Promise((r) => setTimeout(r, (config.expected.time.tolerance_s + 0.1) * 1000));
    const { outcomes } = await run(lines);
    expect(statuses(outcomes)).toEqual(["pass", "pass", "pass"]);
  });

  it("run after reset-button, in order, and all pass on a healthy board", async () => {
    expect(suite.map((t) => t.name).slice(-8, -4)).toEqual(["reset-button", ...NAMES]);
    const { outcomes, relay } = await run(boot());
    expect(statuses(outcomes)).toEqual(["pass", "pass", "pass"]);
    // The stubs of the three tests run without filler, with the options of AC-11.
    const args = relay.stubs.map((s) => serveArgs(s.options).join(" "));
    const [set, rule, certPast, certNow, certAgain] = args.slice(-5);
    expect(set).toContain("--push-screen");
    expect(set).toContain(`--time --time-zone ${config.expected.time.zone} --time-rule ${config.expected.time.rule}`);
    expect(rule).toMatch(/--time --time-zone Etc\/Panelator-Test --time-rule <\+00>0<\+01>-1,\d+\/\d\d:\d\d:\d\d,\d+\/0$/);
    expect(certPast).toContain(`--time-start-ms ${notAfterMs(SERVER_CERT) + 86_400_000}`);
    expect(certNow).not.toContain("--time-start-ms");
    expect(certAgain).toContain("--time --time-zone UTC --time-rule UTC0");
    expect(relay.stubs.slice(-5).map((s) => s.options.downRate)).toEqual([0, 0, 0, 0, 0]);
  });

  it("time-set starts its stub only after it has read the boot after its write (spec 500 AC-4 b)", async () => {
    const { starts } = await run(boot());
    const seen = starts.find((s) => s.options.time)!.lines;
    const last = seen.map((l, i) => (/panelator boot /.test(l) ? i : -1)).filter((i) => i >= 0).pop()!;
    const wipeTz = seen.findIndex((l, i) => i > seen.findLastIndex((x) => x.startsWith("panelator reset source=button")) && l.startsWith("panelator tz source=boot state=none"));
    expect(wipeTz).toBeGreaterThan(0);
    // the last banner read is the one of time-set's write, after reset-button's wipe boot
    expect(last).toBeGreaterThan(wipeTz);
    const after = seen.slice(last);
    expect(after.some((l) => l.startsWith("panelator tz source=boot state=none"))).toBe(true);
    expect(after).toContain("panelator screen source=boot state=none");
  });

  it("time-set fails before its stub when the boot after the write is not empty, or has no lines (spec 500 AC-1, AC-2)", async () => {
    const part = network(SHA).timeSet;
    const skipped = { "time-rule": { status: "skip" }, "time-cert-dates": { status: "skip" } };
    const cases: [string[], string][] = [
      [part.filter((l) => !/panelator boot /.test(l)), "no boot banner after the network write"],
      [part.filter((l) => !/tz source=boot/.test(l)), "no tz source=boot line in the boot after the network write"],
      [part.filter((l) => l !== screenNone), "no screen source=boot line in the boot after the network write"],
      [part.map((l) => (l === tzLine("boot", "none", "-", 0) ? tzLine("boot", "loaded", "Asia/Kolkata", 19800) : l)), "already holds a stored rule before time-set's stub started: panelator tz source=boot state=loaded"],
      [part.map((l) => (l === screenNone ? "panelator screen source=boot state=applied placements=1 stored=1" : l)), "already holds a stored screen before time-set's stub started: panelator screen source=boot state=applied"],
      [part.map((l) => (l === screenNone ? "panelator screen source=boot state=applied placements=1 stored=1" : l === tzLine("boot", "none", "-", 0) ? tzLine("boot", "loaded", "Asia/Kolkata", 19800) : l)), "already holds a stored rule"],
    ];
    for (const [timeSet, message] of cases) {
      const { outcomes, starts } = await run(boot({ timeSet }));
      expect(outcomes["time-set"]).toMatchObject(failing(message));
      expect(outcomes["time-set"]!.message).toContain("stub events:");
      expect(starts.some((s) => s.options.time)).toBe(false);
      expect(outcomes).toMatchObject(skipped);
    }
  });

  it("time-set names a further boot after its stub started (spec 500 AC-3)", async () => {
    const part = network(SHA).timeSet;
    const at = part.indexOf(screenNone) + 1;
    const noPush = (l: string) => !/panelator screen source=push/.test(l);
    const again = [...part.slice(0, at), banner(SHA), ...part.slice(at)].filter(noPush);
    const o = await outcome("time-set", boot({ timeSet: again }));
    expect(o).toMatchObject(failing("no screen source=push state=applied"));
    expect(o.message).toContain("the board booted again after time-set's stub started: panelator boot ");
    const plain = await outcome("time-set", boot({ timeSet: part.filter(noPush) }));
    expect(plain).toMatchObject(failing("no screen source=push state=applied"));
    expect(plain.message).not.toContain("the board booted again");
  });

  it("time-set fails with each thing it checks", async () => {
    expect(await outcome("time-set", boot({ timeSet: network(SHA).timeSet.filter((l) => !/panelator time /.test(l)) }))).toMatchObject(failing("time line with first=1"));
    expect(await outcome("time-set", edit("timeSet", /panelator time /, "panelator time unix_ms=5 zone=Asia/Kolkata first=1"))).toMatchObject(failing("not unix_ms="));
    expect(await outcome("time-set", edit("timeSet", /panelator tz source=relay/, tzLine("relay", "stored", "Asia/Kolkata", 3600)))).toMatchObject(failing("not state=stored zone=Asia/Kolkata utc_offset_s=19800"));
    expect(await outcome("time-set", edit("timeSet", /panelator tz source=relay/, tzLine("relay", "refused", "Asia/Kolkata", 0)))).toMatchObject(failing("not state=stored"));
    expect(await outcome("time-set", edit("timeSet", /panelator screen source=push/, null))).toMatchObject(failing("no screen source=push state=applied"));
    expect(await outcome("time-set", edit("timeSet", /module=clock x=0/, null))).toMatchObject(failing("no placement line"));
    const unset = (l: string) => l.replace("clock=set", "clock=unset");
    expect(await outcome("time-set", edit("timeSet", /^panelator status.*uptime_s=20 /, unset(network(SHA).timeSet.find((l) => /uptime_s=20 /.test(l))!)))).toMatchObject(failing("clock=unset, not set"));
    const wrong = network(SHA).timeSet.find((l) => /uptime_s=15 /.test(l))!.replace("utc_offset_s=19800", "utc_offset_s=0");
    expect(await outcome("time-set", edit("timeSet", /^panelator status.*uptime_s=15 /, wrong))).toMatchObject(failing("utc_offset_s=0, not 19800"));
    const far = network(SHA).timeSet.find((l) => /uptime_s=20 /.test(l))!.replace(/unix_s=\d+/, "unix_s=1000");
    expect(await outcome("time-set", edit("timeSet", /^panelator status.*uptime_s=20 /, far))).toMatchObject(failing("from the host's"));
    const none = edit("timeSet", /^panelator calls i=0 module=clock hz=1 calls=20/, null);
    expect(await outcome("time-set", none)).toMatchObject(failing("no calls line for clock"));
    const slow = edit("timeSet", /^panelator calls i=0 module=clock hz=1 calls=20/, "panelator calls i=0 module=clock hz=1 calls=12 us_avg=300 us_max=900 overruns=0");
    expect(await outcome("time-set", slow)).toMatchObject(failing("calls rose by 2"));
    const silent = new FakeRelay();
    silent.silent = ["time"];
    expect(await outcome("time-set", boot(), silent)).toMatchObject(failing("printed no time event"));
  });

  it("time-set fails when the boot printed no banner", async () => {
    expect(await outcome("time-set", boot(), undefined, "time-set")).toMatchObject(failing("no boot banner"));
  });

  it("time-set fails when the wipe left a stored rule, quotes the lines and the stub's events", async () => {
    const lines = boot().map((l) => l.replace("tz source=boot state=none zone=- utc_offset_s=0", "tz source=boot state=loaded zone=Asia/Kolkata utc_offset_s=19800"));
    const failed = await outcome("time-set", lines);
    expect(failed).toMatchObject(failing("no tz source=boot state=none line after the wipe"));
    expect(failed).toMatchObject(failing("lines:"));
    expect(failed).toMatchObject(failing("stub events:"));
  });

  it("time-rule fails with each thing it checks", async () => {
    expect(await outcome("time-rule", edit("timeRule", /first=0/, null))).toMatchObject(failing("time line with first=0"));
    expect(await outcome("time-rule", edit("timeRule", /panelator tz source=relay/, tzLine("relay", "stored", TIME_RULE_ZONE, 3600)))).toMatchObject(failing("not state=stored zone=Etc/Panelator-Test utc_offset_s=0"));
    const early = network(SHA).timeRule.find((l) => /uptime_s=30 /.test(l))!.replace("utc_offset_s=0", "utc_offset_s=3600");
    expect(await outcome("time-rule", edit("timeRule", /^panelator status.*uptime_s=30 /, early))).toMatchObject(failing("before T says utc_offset_s=3600, not 0"));
    const late = network(SHA).timeRule.find((l) => /uptime_s=90 /.test(l))!.replace("utc_offset_s=3600", "utc_offset_s=0");
    expect(await outcome("time-rule", edit("timeRule", /^panelator status.*uptime_s=90 /, late))).toMatchObject(failing("or more after T says utc_offset_s=0, not 3600"));
    expect(await outcome("time-rule", edit("timeRule", /tz source=boot/, tzLine("boot", "none", "-", 0)))).toMatchObject(failing("not state=loaded zone=Etc/Panelator-Test"));
    const set = network(SHA).timeRule.find((l) => /clock=unset/.test(l))!.replace("clock=unset", "clock=set");
    expect(await outcome("time-rule", edit("timeRule", /clock=unset/, set))).toMatchObject(failing("clock=set, not unset"));
  });

  it("time-rule fails when no status line is read before T, or none after it in time", async () => {
    const head = network(SHA).timeRule.slice(0, 2);
    const lines = boot({ timeRule: [...head, ...ruleFrom(90)] });
    expect(await outcome("time-rule", lines, undefined, "", { test: "time-rule", ms: -70_000 })).toMatchObject(failing("no status line was read before T"));
    expect(await outcome("time-rule", lines, undefined, "", { test: "time-rule", ms: -200_000 })).toMatchObject(failing("no status line read after T arrived in time"));
  });

  it("time-rule fails when the boot after the stub ended printed no banner", async () => {
    const lines = network(SHA).timeRule.filter((l, i, all) => !(i > all.indexOf("reboot") && /panelator boot /.test(l)));
    expect(await outcome("time-rule", boot({ timeRule: lines }))).toMatchObject(failing("boot banner after the reset"));
  });

  it("time-cert-dates fails with each thing it checks after the retries", async () => {
    const cert = network(SHA).timeCert;
    const at = cert.indexOf("reboot");
    const without = (find: RegExp, from = at) => cert.filter((l, i) => !(i > from && find.test(l)));
    const connectedAfter = "panelator relay state=connected attempt=1 ms=700";
    // The board connects while the clock says the certificate expired.
    expect(await outcome("time-cert-dates", boot({ timeCert: [...cert.slice(0, at - 1), connectedAfter, ...cert.slice(at - 1)] }))).toMatchObject(failing("the board connected to a stub whose certificate is out of date"));
    // The first time is not from past notAfter.
    expect(await outcome("time-cert-dates", edit("timeCert", /^panelator time /, timeLine(1000, "UTC", 1)))).toMatchObject(failing("not from"));
    expect(await outcome("time-cert-dates", edit("timeCert", /^panelator tz source=relay/, tzLine("relay", "stored", "UTC", 3600)))).toMatchObject(failing("not zone=UTC utc_offset_s=0"));
    expect(await outcome("time-cert-dates", boot({ timeCert: without(/panelator boot /), portal: [], portalJoin: [] }))).toMatchObject(failing("boot banner after the reset"));
    const noConnect = cert.filter((l, i) => !(i > at && /state=connected/.test(l)));
    expect(await outcome("time-cert-dates", boot({ timeCert: noConnect }))).toMatchObject(failing("relay state=connected line after the reset"));
    expect(await outcome("time-cert-dates", boot({ timeCert: without(/^panelator time /) }))).toMatchObject(failing("time line with first=1 after the reset"));
    expect(await outcome("time-cert-dates", boot({ timeCert: cert.map((l, i) => (i > at && /^panelator time /.test(l) ? timeLine(1000, "UTC", 1) : l)) }))).toMatchObject(failing("is not the host's"));
    const last = cert.length - 1;
    expect(await outcome("time-cert-dates", boot({ timeCert: cert.slice(0, last) }))).toMatchObject(failing("relay state=connected line with a valid certificate"));
  });

  it("time-cert-dates fails with each thing it checks", async () => {
    expect(await outcome("time-cert-dates", edit("timeCert", /^panelator relay state=connected/, null))).toMatchObject(failing("relay state=connected line (the first connection of a boot is not checked)"));
    expect(await outcome("time-cert-dates", edit("timeCert", /^panelator time /, null))).toMatchObject(failing("time line with first=1"));
    expect(await outcome("time-cert-dates", edit("timeCert", /attempt=2 error=cert/, null))).toMatchObject(failing("only 1 of 2"));
    expect(await outcome("time-cert-dates", edit("timeCert", /attempt=2 error=cert/, "panelator relay state=retry attempt=2 error=tls in_ms=2000"))).toMatchObject(failing("not error=cert"));
    expect(await outcome("time-cert-dates", edit("timeCert", /attempt=2 error=cert/, "panelator relay state=connected attempt=2 ms=500"))).toMatchObject(failing("only 1 of 2"));
    const hello = new FakeRelay();
    hello.refusesExpired = false;
    expect(await outcome("time-cert-dates", boot(), hello)).toMatchObject(failing("the stub reports a hello"));
  });

  it("each test is skipped, with a message, when the one it starts from did not pass", async () => {
    const { outcomes } = await run(edit("timeSet", /panelator time /, null));
    expect(outcomes["time-set"]!.status).toBe("fail");
    expect(outcomes["time-rule"]).toEqual({ status: "skip", message: "time-set did not pass" });
    expect(outcomes["time-cert-dates"]).toEqual({ status: "skip", message: "time-rule did not pass" });
    const broken = await run(boot().filter((l) => !/reset source=button/.test(l)));
    expect(broken.outcomes["reset-button"]!.status).toBe("fail");
    expect(broken.outcomes["time-set"]).toEqual({ status: "skip", message: "reset-button did not pass" });
  });
});

describe("the rule of time-rule", () => {
  const rule = (iso: string) => timeRule(Date.parse(iso) / 1000);
  it("counts the day from 0, gives the UTC time and ends half a year later", () => {
    expect(rule("2027-01-01T00:00:00Z")).toBe("<+00>0<+01>-1,0/00:00:00,182/0");
    expect(rule("2027-12-31T23:00:05Z")).toBe("<+00>0<+01>-1,364/23:00:05,181/0");
    expect(rule("2028-12-31T12:30:00Z")).toBe("<+00>0<+01>-1,365/12:30:00,182/0");
    expect(rule("2027-06-30T23:59:59Z")).toBe("<+00>0<+01>-1,180/23:59:59,362/0");
    expect(rule("2028-03-01T00:00:00Z")).toBe("<+00>0<+01>-1,60/00:00:00,242/0");
  });
  it("starts a minute after the host's time, rounded up to a second", () => {
    expect(startOf(1_000_000_000_000)).toBe(1_000_000_060);
    expect(startOf(1_000_000_000_001)).toBe(1_000_000_061);
  });
});

describe("the lines of the time tests", () => {
  it("are read by name", () => {
    expect(parseTime("panelator time unix_ms=1798761600000 zone=Asia/Kolkata first=1")).toEqual({ unix_ms: 1798761600000, zone: "Asia/Kolkata", first: true });
    expect(parseTz("panelator tz source=boot state=none zone=- utc_offset_s=0")).toEqual({ source: "boot", state: "none", zone: "-", utc_offset_s: 0 });
    expect(parseTz("panelator tz source=relay state=store-failed zone=UTC utc_offset_s=-3600")).toMatchObject({ state: "store-failed", utc_offset_s: -3600 });
    expect(parseTz("panelator tz source=relay state=bogus zone=UTC utc_offset_s=0")).toBeNull();
    const status = parseStatus(`${network(SHA).timeSet.find((l) => /uptime_s=10 /.test(l))}`);
    expect(status).toMatchObject({ clock: "set", utc_offset_s: 19800 });
    expect(parseStatus(`panelator status sha=${SHA} uptime_s=1 resets=0 free_heap=1 free_psram=1`)?.clock).toBeUndefined();
  });
});

describe("the stub's options of AC-11 in the harness", () => {
  const base = { certDir: "/c", host: "h", port: 1, downRate: 0, downSize: 1 };
  it("are passed only when asked for", () => {
    expect(serveArgs(base).join(" ")).not.toContain("--time");
    expect(serveArgs({ ...base, time: true, timeStartMs: 5, timeZone: "UTC", timeRule: "UTC0" }).join(" ")).toContain("--time --time-start-ms 5 --time-zone UTC --time-rule UTC0");
    expect(serveArgs({ ...base, time: true }).slice(-1)).toEqual(["--time"]);
  });
});
