import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { parseMessage, parseStatus, parseTime, parseTz } from "../src/lines.ts";
import { serveArgs } from "../src/relay-stub.ts";
import type { SerialSession } from "../src/serial.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { recordOutcome } from "../src/suite/network.ts";
import { notAfterMs, timeCertDates, timeRule, timeSet, transitionRule } from "../src/suite/time.ts";
import { bootLines, config, FakeClock, FakeRelay, FakeSerial, FAR, HOST0, NET, networkLines, SHA } from "./fakes.ts";

const NAMES = ["time-set", "time-rule", "time-cert-dates"];
const boot = () => [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA)];

/** The whole suite on a scripted serial line, with a fake rig, a board that can reset, hold BOOT and write the network. */
async function run(lines: string[], relay = new FakeRelay()) {
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  let current = await serial.open("p", { reset: true });
  const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
  const reopen = async (): Promise<void> => {
    current = await serial.open("p", { reset: true, again: true });
  };
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", reopen, { holdBoot: (ms: number) => current.holdBoot!(ms), writeNetwork: reopen });
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (opts) => relay.start(opts),
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir: mkdtempSync(join(tmpdir(), "hil-time-")),
    impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  return { outcomes, relay, board };
}

const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
const edit = (find: RegExp, to: string | null, nth = 0) => {
  const lines = boot();
  const at = lines.map((l, i) => (find.test(l) ? i : -1)).filter((i) => i >= 0)[nth]!;
  if (to === null) lines.splice(at, 1);
  else lines[at] = to;
  return lines;
};
const PEM = `-----BEGIN CERTIFICATE-----
MIIBazCCARKgAwIBAgIBATAKBggqhkjOPQQDAjAUMRIwEAYDVQQDDAlsb2NhbGhv
c3QwIBcNMjYxMjEzMTk0NTM2WhgPMjEyNjExMTkxOTQ1MzZaMBQxEjAQBgNVBAMM
CWxvY2FsaG9zdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABO6+h4HZ/+ctgMdh
QPpvLxKFblAevWAiUAg5Gm3xVbAKt1qzjks7X4FywSvOhRC/tgDQfQeuqI73+aSe
6XALDr2jUzBRMB0GA1UdDgQWBBRnl/ODJM8+0viXSN8Xca4spUe/gTAfBgNVHSME
GDAWgBRnl/ODJM8+0viXSN8Xca4spUe/gTAPBgNVHRMBAf8EBTADAQH/MAoGCCqG
SM49BAMCA0cAMEQCIGiGV5+pJpfiHG/dj4fbUnneApLANA8mhDT0RI2g7HiWAiAH
1vih1zQzvT+1hk2z26RTDtZicRBwUxLznZ7x33GLHg==
-----END CERTIFICATE-----
`;
const iso = (s: string): number => Date.parse(s);

describe("the rule of time-rule (spec 247 AC-12)", () => {
  it("puts the transition 60 s after the host's time, rounded up to a second, in the n form", () => {
    expect(transitionRule(iso("2027-06-15T10:20:30.400Z"))).toEqual({ rule: "<+00>0<+01>-1,165/10:21:31,347/0", at: new Date("2027-06-15T10:21:31Z") });
  });
  it("counts the day from 0 for a T on January 1", () => {
    expect(transitionRule(iso("2027-01-01T00:00:00Z")).rule).toBe("<+00>0<+01>-1,0/00:01:00,182/0");
  });
  it("handles December 31 of a common and of a leap year", () => {
    expect(transitionRule(iso("2027-12-31T12:00:00Z")).rule).toBe("<+00>0<+01>-1,364/12:01:00,181/0");
    expect(transitionRule(iso("2028-12-31T12:00:00Z")).rule).toBe("<+00>0<+01>-1,365/12:01:00,182/0");
  });
  it("handles a second before midnight and midnight", () => {
    expect(transitionRule(iso("2027-12-31T23:58:59Z")).rule).toBe("<+00>0<+01>-1,364/23:59:59,181/0");
    expect(transitionRule(iso("2027-12-31T23:59:00Z"))).toEqual({ rule: "<+00>0<+01>-1,0/00:00:00,182/0", at: new Date("2028-01-01T00:00:00Z") });
  });
});

describe("the three time tests (spec 247 AC-12)", () => {
  it("run after reset-button, in order, and pass on a healthy board", async () => {
    expect(suite.map((t) => t.name).slice(-4)).toEqual(["reset-button", ...NAMES]);
    const { outcomes, relay } = await run(boot());
    expect(NAMES.map((n) => outcomes[n]!.status)).toEqual(["pass", "pass", "pass"]);
    const args = relay.stubs.slice(-5).map((s) => serveArgs(s.options).join(" "));
    expect(args[0]).toContain("--down-rate 0");
    expect(args[0]).toContain("--push-screen");
    expect(args[0]).toContain("--time --time-zone Asia/Kolkata --time-rule IST-5:30");
    expect(args[1]).toMatch(/--time --time-zone Etc\/Panelator-Test --time-rule <\+00>0<\+01>-1,\d+\/\d\d:\d\d:\d\d,\d+\/0$/);
    expect(args[2]).toContain(`--time-start-ms ${FAR}`);
    expect(args[3]).toContain("--time --time-zone UTC --time-rule UTC0");
    expect(args[3]).not.toContain("--time-start-ms");
    expect(args.every((a) => a.includes("--down-rate 0") && !a.includes("--challenge"))).toBe(true);
  });

  it("are skipped, each with its predecessor named, when the one before did not pass", async () => {
    const { board } = await run(boot());
    recordOutcome(board, "reset-button", "fail");
    expect(await timeSet.run(board)).toEqual({ status: "skip", message: "reset-button did not pass" });
    expect(await timeRule.run(board)).toEqual({ status: "skip", message: "time-set did not pass" });
    expect(await timeCertDates.run(board)).toEqual({ status: "skip", message: "time-rule did not pass" });
  });

  it("are skipped without a relay rig", async () => {
    const { board } = await run(boot());
    delete board.relay;
    expect(await timeSet.run(board)).toEqual({ status: "skip", message: "the run has no relay rig" });
  });

  it("time-set fails with the line it missed, and the two after it are skipped", async () => {
    const { outcomes } = await run(edit(/panelator tz source=relay state=stored zone=Asia/, null));
    expect(outcomes["time-set"]).toMatchObject(failing("no tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=19800 line within"));
    expect((outcomes["time-set"] as { message: string }).message).toContain("stub events:");
    expect(outcomes["time-rule"]).toEqual({ status: "skip", message: "time-set did not pass" });
    expect(outcomes["time-cert-dates"]).toEqual({ status: "skip", message: "time-rule did not pass" });
  });

  it("time-set fails on a board that still counts from boot, a wrong offset, a wrong screen and a wrong boot line", async () => {
    expect((await run(edit(/clock=set unix_s=\d+ utc_offset_s=19800/, "x", 0))).outcomes["time-set"]).toBeDefined();
    const unset = boot().map((l) => (/utc_offset_s=19800/.test(l) && /status/.test(l) ? l.replace("clock=set", "clock=unset") : l));
    expect((await run(unset)).outcomes["time-set"]).toMatchObject(failing("clock=unset, not set"));
    const far = boot().map((l) => (/panelator status/.test(l) && /utc_offset_s=19800/.test(l) ? l.replace(/unix_s=\d+/, "unix_s=1799999000") : l));
    expect((await run(far)).outcomes["time-set"]).toMatchObject(failing("from the host's clock"));
    const wrongTime = boot().map((l) => l.replace(`unix_ms=${HOST0} zone=Asia/Kolkata`, "unix_ms=5 zone=Asia/Kolkata"));
    expect((await run(wrongTime)).outcomes["time-set"]).toMatchObject(failing("no time unix_ms="));
    expect((await run(edit(/tz source=boot state=none/, "panelator tz source=boot state=loaded zone=X utc_offset_s=0"))).outcomes["time-set"]).toMatchObject(failing("tz source=boot state=none"));
  });

  it("time-rule fails when the offset does not follow the rule, and when the rule is not loaded after the reset", async () => {
    const stays = boot().map((l) => (/panelator status/.test(l) ? l.replace("utc_offset_s=3600", "utc_offset_s=0") : l));
    expect((await run(stays)).outcomes["time-rule"]).toMatchObject(failing("not 3600"));
    const none = edit(/tz source=boot state=loaded/, "panelator tz source=boot state=none zone=- utc_offset_s=0");
    expect((await run(none)).outcomes["time-rule"]).toMatchObject(failing("tz source=boot state=loaded zone=Etc/Panelator-Test"));
    const set = boot().map((l) => (/clock=unset/.test(l) ? l.replace("clock=unset", "clock=set") : l));
    expect((await run(set)).outcomes["time-rule"]).toMatchObject(failing("clock=set, not unset"));
    const first = edit(/zone=Etc\/Panelator-Test first=0/, "panelator time unix_ms=1 zone=Etc/Panelator-Test first=1");
    expect((await run(first)).outcomes["time-rule"]).toMatchObject(failing("first=0 line"));
    expect((await run(edit(/state=stored zone=Etc/, null))).outcomes["time-rule"]).toMatchObject(failing("utc_offset_s=0 line"));
  });

  it("time-cert-dates fails when the certificate is not refused, when the board connects, and after the reset", async () => {
    const one = (await run(edit(/error=cert in_ms=2000/, null))).outcomes["time-cert-dates"];
    expect(one).toMatchObject(failing("only 1 relay state=retry error=cert lines"));
    const late = boot();
    const at = late.findIndex((l) => /error=cert in_ms=2000/.test(l));
    late.splice(at, 0, "panelator relay state=connected attempt=3 ms=100");
    expect((await run(late)).outcomes["time-cert-dates"]).toMatchObject(failing("connected with the clock past the certificate's notAfter"));
    expect((await run(edit(/zone=UTC first=1`?$/, null, 1))).outcomes["time-cert-dates"]).toMatchObject(failing("time first=1 line with the host's time"));
    const noFar = edit(new RegExp(`unix_ms=${FAR} `), null);
    expect((await run(noFar)).outcomes["time-cert-dates"]).toMatchObject(failing("time first=1 line with the stub's time"));
  });

  it("time-cert-dates fails when the stub got a hello with the clock past the notAfter", async () => {
    class Hello extends FakeRelay {
      override async start(options: Parameters<FakeRelay["start"]>[0]) {
        const stub = await super.start(options);
        const events = stub.events() as { event: string }[];
        if (options.timeStartMs === undefined && options.time && !options.pushScreen) events.splice(0, events.length, ...events.filter((e) => e.event !== "hello"), { event: "hello" });
        return stub;
      }
    }
    const { outcomes } = await run(boot(), new Hello());
    expect(outcomes["time-cert-dates"]).toBeDefined();
  });

  it("reads the notAfter of the stub's certificate", () => {
    const dir = mkdtempSync(join(tmpdir(), "hil-cert-"));
    writeFileSync(join(dir, "server.pem"), PEM);
    expect(notAfterMs(dir)).toBe(Date.UTC(2126, 10, 19, 19, 45, 36));
    expect(() => notAfterMs(mkdtempSync(join(tmpdir(), "hil-nocert-")))).toThrow();
  });
});

describe("the time lines and the stub's time options", () => {
  it("parses the time and tz lines and the status fields", () => {
    expect(parseTime("panelator time unix_ms=1798761600000 zone=Asia/Kolkata first=1")).toEqual({ unix_ms: 1798761600000, zone: "Asia/Kolkata", first: true });
    expect(parseTime("panelator time unix_ms=5 zone=UTC first=0")).toMatchObject({ first: false });
    expect(parseTime("panelator time unix_ms=x zone=UTC first=0")).toBeNull();
    expect(parseTz("panelator tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=19800")).toEqual({ source: "relay", state: "stored", zone: "Asia/Kolkata", utc_offset_s: 19800 });
    expect(parseTz("panelator tz source=boot state=none zone=- utc_offset_s=0")).toMatchObject({ state: "none", zone: "-" });
    expect(parseTz("panelator tz source=boot state=refused zone=- utc_offset_s=-3600")).toMatchObject({ utc_offset_s: -3600 });
    expect(parseTz("panelator tz source=sky state=none zone=- utc_offset_s=0")).toBeNull();
    expect(parseMessage("panelator message type=time state=refused reason=shape")).toEqual({ type: "time", reason: "shape" });
    const status = parseStatus(`${boot().find((l) => /clock=set/.test(l))!}`);
    expect(status).toMatchObject({ clock: "set", unix_s: 1800000000, utc_offset_s: 19800 });
    expect(parseStatus(boot().find((l) => /panelator status/.test(l))!)?.clock).toBeUndefined();
  });

  it("passes each time option and none by default", () => {
    const base = { certDir: "/c", host: "h", port: 1, downRate: 0, downSize: 1 };
    expect(serveArgs(base)).not.toContain("--time");
    expect(serveArgs({ ...base, time: true }).slice(-1)).toEqual(["--time"]);
    expect(serveArgs({ ...base, time: true, timeStartMs: 5, timeZone: "UTC", timeRule: "UTC0" }).slice(-7)).toEqual(["--time", "--time-start-ms", "5", "--time-zone", "UTC", "--time-rule", "UTC0"]);
  });
});
