import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { holdBoot, HOLD_LINES, RELEASE_LINES } from "../src/boot-hold.ts";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { parseAuth, parseButton, parseClaim, parseIdentity, parseMessage, parsePortal, parseReset, parseSetup, parseStatus } from "../src/lines.ts";
import { serveArgs } from "../src/relay-stub.ts";
import type { SerialSession } from "../src/serial.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { bootLines, config, FakeClock, FakeRelay, FakeSerial, KEY, NET, SERVER_CERT, netStatus, network, networkLines, SHA } from "./fakes.ts";

/** A directory with the stub's server.pem, which the time tests read. */
const certDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "hil-prov-"));
  writeFileSync(join(dir, "server.pem"), SERVER_CERT);
  return dir;
};

const NAMES = ["identity-created", "identity-kept", "claim-code", "reset-relay", "claim-claimed", "reset-button"];

const boot = (over: Partial<ReturnType<typeof network>> = {}) => [
  ...bootLines(SHA).slice(0, -networkLines(SHA).length),
  ...networkLines(SHA, over),
];

interface Options {
  relay?: FakeRelay;
  /** Makes the network write fail. */
  failWrite?: boolean;
  noHold?: boolean;
}

/** The whole suite on a scripted serial line, with a fake rig, a board that can reset, hold BOOT and write the network. */
async function run(lines: string[], o: Options = {}) {
  const relay = o.relay ?? new FakeRelay();
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  serial.assetDumps = 2;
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
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", reopen, {
    writeLine: (l: string) => current.write!(l),
    ...(o.noHold ? {} : { holdBoot: (ms: number) => current.holdBoot!(ms) }),
    writeNetwork,
  });
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (opts) => relay.start(opts),
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir: certDir(),
    impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  return { outcomes, relay, serial, writes, board };
}
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
/** The healthy provisioning script with one line replaced by a function of it. */
const edit = (find: RegExp, to: string | null, nth = 0) => {
  const lines = boot();
  const at = lines.map((l, i) => (find.test(l) ? i : -1)).filter((i) => i >= 0)[nth]!;
  if (to === null) lines.splice(at, 1);
  else lines[at] = to;
  return lines;
};
const STATUS_SETUP = /^panelator status .* setup=code/;

describe("the six provisioning tests (spec 235 AC-20)", () => {
  it("run after the screen tests, in order, and all pass on a healthy board", async () => {
    expect(suite.map((t) => t.name).slice(-14, -7)).toEqual(["asset-drop", ...NAMES]);
    const { outcomes, relay, serial, writes } = await run(boot());
    expect(statuses(outcomes)).toEqual(Array(6).fill("pass"));
    // The stubs: challenge always, then the code, the reset, the name, the name with the pushed screen.
    const args = relay.stubs.map((s) => serveArgs(s.options).join(" "));
    const prov = args.slice(-10, -5);
    expect(prov.every((a) => a.includes("--challenge"))).toBe(true);
    expect(prov[1]).toContain(`--claim-code ${config.expected.provisioning.claim_code}`);
    expect(prov[2]).toContain("--factory-reset");
    expect(prov[3]).toContain('--claimed-name HIL board');
    expect(prov[4]).toContain("--push-screen");
    // BOOT is held for 3 s then 11 s, and 11 s again by portal-screen; the board's network is written once in the middle and once at the end.
    expect(serial.holds).toEqual([3000, 11000, 11000]);
    expect(writes).toEqual(["write", "write", "write", "write"]); // the third is time-set's, the fourth portal-screen's
  });

  it("identity-created fails with no created line, a wrong auth line, no auth event, an invalid or a mismatching one", async () => {
    expect((await run(edit(/identity state=created/, null))).outcomes["identity-created"]).toMatchObject(failing("printed no identity state=created"));
    expect((await run(edit(/panelator auth key=/, "panelator auth key=aaaaaaaaaaaaaaaa bytes=65"))).outcomes["identity-created"]).toMatchObject(failing("auth key is aaaaaaaaaaaaaaaa, not its identity's"));
    expect((await run(edit(/panelator auth key=/, null))).outcomes["identity-created"]).toMatchObject(failing("no auth key line"));
    const silent = new FakeRelay();
    silent.silent = ["auth"];
    expect((await run(boot(), { relay: silent })).outcomes["identity-created"]).toMatchObject(failing("printed no auth event"));
    const invalid = new FakeRelay();
    invalid.authValid = false;
    const bad = await run(boot(), { relay: invalid });
    expect(bad.outcomes["identity-created"]).toMatchObject(failing("is not valid"));
    expect(bad.outcomes["identity-created"]).toMatchObject(failing("stub events:"));
    const other = new FakeRelay();
    other.key = "ffffffffffffffff";
    expect((await run(boot(), { relay: other })).outcomes["identity-created"]).toMatchObject(failing("does not begin with the board's key"));
  });

  it("skips each test whose start did not succeed, with a message", async () => {
    const { outcomes } = await run(edit(/identity state=created/, null));
    expect(outcomes["identity-created"]!.status).toBe("fail");
    let before = "identity-created";
    for (const name of NAMES.slice(1)) {
      expect(outcomes[name]).toEqual({ status: "skip", message: `${before} did not pass` });
      before = name;
    }
  });

  it("skips all six when screen-offline did not pass", async () => {
    const { outcomes } = await run(boot({ offline: [] }));
    expect(outcomes["screen-offline"]!.status).not.toBe("pass");
    expect(outcomes["identity-created"]).toEqual({ status: "skip", message: "screen-offline did not pass" });
  });

  it("identity-kept fails when the board loads another key, or the next auth is another key", async () => {
    expect((await run(edit(/identity state=loaded/, "panelator identity state=created key=1111111111111111"))).outcomes["identity-kept"]).toMatchObject(failing("not state=loaded key=0123456789abcdef"));
    expect((await run(edit(/identity state=loaded/, null))).outcomes["identity-kept"]).toMatchObject(failing("the identity after the reset is"));
  });

  it("claim-code fails with no code line, no setup screen, a status that says another setup, or no setup=none after the close", async () => {
    expect((await run(edit(/claim state=code/, null))).outcomes["claim-code"]).toMatchObject(failing("no claim state=code line"));
    expect((await run(edit(/setup screen=code/, null))).outcomes["claim-code"]).toMatchObject(failing("no setup screen=code line"));
    expect((await run(edit(STATUS_SETUP, netStatus(SHA, 305, { screen: "config", pushes: 1, setup: "portal" }), 2))).outcomes["claim-code"]).toMatchObject(failing("says setup=portal, not code"));
    expect((await run(edit(/setup screen=none/, null))).outcomes["claim-code"]).toMatchObject(failing("no setup screen=none line"));
    const silent = new FakeRelay();
    silent.silent = ["sent"];
    expect((await run(boot(), { relay: silent })).outcomes["claim-code"]).toMatchObject(failing("printed no sent event"));
  });

  it("claim-code fails when the content rate does not hold", async () => {
    const slow = edit(STATUS_SETUP, netStatus(SHA, 310, { screen: "config", pushes: 1, setup: "code", fps: "40.00" }), 2);
    expect((await run(slow)).outcomes["claim-code"]).toMatchObject(failing("rendering:"));
  });

  it("reset-relay finds setup=portal after a boot that printed three status lines before the portal (issue 1644)", async () => {
    const early = [0, 5, 10].map((t) => netStatus(SHA, t, { screen: "live", setup: "none" }));
    const withEarly = (after: string[]) => {
      const lines = edit(/portal state=up/, null);
      const net = lines.findIndex((l) => /net config=missing/.test(l));
      lines.splice(net + 1, 0, ...early, "panelator portal state=up ssid=panelator-a1b2", ...after);
      return lines;
    };
    const ok = await run(withEarly([netStatus(SHA, 15, { screen: "live", setup: "portal" })]));
    expect(ok.outcomes["reset-relay"]).toMatchObject({ status: "pass" });
    // Three non-matching statuses after the portal line still fail, though a fourth matches.
    const late = [15, 20, 25].map((t) => netStatus(SHA, t, { screen: "live", setup: "none" }));
    const bad = await run(withEarly([...late, netStatus(SHA, 30, { screen: "live", setup: "portal" })]));
    expect(bad.outcomes["reset-relay"]).toMatchObject(failing("no status line says setup=portal"));
  });

  it("reset-relay fails with no reset line, the same key, no portal, a wrong ssid, no config=missing or no setup=portal", async () => {
    expect((await run(edit(/reset source=relay/, null))).outcomes["reset-relay"]).toMatchObject(failing("no reset source=relay"));
    expect((await run(edit(/reset source=relay/, "panelator reset source=relay nvs=failed storage=ok"))).outcomes["reset-relay"]).toMatchObject(failing("no reset source=relay"));
    expect((await run(edit(/identity state=created key=fedcba/, `panelator identity state=created key=${KEY}`))).outcomes["reset-relay"]).toMatchObject(failing("is the old key"));
    expect((await run(edit(/portal state=up/, null))).outcomes["reset-relay"]).toMatchObject(failing("no portal state=up"));
    expect((await run(edit(/portal state=up/, "panelator portal state=up ssid=panelator-xyz"))).outcomes["reset-relay"]).toMatchObject(failing("not panelator-<4 hex>"));
    expect((await run(edit(/net config=missing/, null))).outcomes["reset-relay"]).toMatchObject(failing("no net config=missing"));
    expect((await run(edit(/setup=portal/, netStatus(SHA, 5, { screen: "live", setup: "none" })))).outcomes["reset-relay"]).toMatchObject(failing("no status line says setup=portal"));
  });

  it("claim-claimed fails with no claimed line, no claimed screen, a status that does not say it, or a screen that is not replaced", async () => {
    expect((await run(boot().filter((l) => !/claim state=claimed/.test(l)))).outcomes["claim-claimed"]).toMatchObject(failing("no claim state=claimed"));
    expect((await run(edit(/claim state=claimed/, null, 1))).outcomes["claim-claimed"]).toMatchObject(failing("no second claim state=claimed"));
    expect((await run(edit(/setup screen=claimed/, null))).outcomes["claim-claimed"]).toMatchObject(failing("no setup screen=claimed"));
    expect((await run(boot().filter((l) => !/setup=claimed/.test(l)))).outcomes["claim-claimed"]).toMatchObject(failing("no status line says setup=claimed"));
    expect((await run(edit(/source=push state=applied/, null, 3))).outcomes["claim-claimed"]).toMatchObject(failing("no screen source=push state=applied"));
    expect((await run(edit(/setup screen=none/, null, 1))).outcomes["claim-claimed"]).toMatchObject(failing("no setup screen=none line after the screen was pushed"));
    const lines = boot().map((l) => (/setup=none/.test(l) ? l.replace("screen=config", "screen=live") : l));
    expect((await run(lines)).outcomes["claim-claimed"]).toMatchObject(failing("no status line says setup=none screen=config"));
  });

  it("claim-claimed fails when the network cannot be written", async () => {
    expect((await run(boot(), { failWrite: true })).outcomes["claim-claimed"]).toMatchObject(failing("writing the network configuration failed"));
  });

  it("reset-button fails when held_ms is out of range, a reset follows the short hold, the long hold does not wipe or the key is kept", async () => {
    const hold = (n: number) => edit(/held_ms=/, `panelator button state=released held_ms=${n}`);
    expect((await run(hold(1500))).outcomes["reset-button"]).toMatchObject(failing("held_ms is 1500"));
    expect((await run(hold(2000 - config.expected.provisioning.held_tolerance_ms))).outcomes["reset-button"]!.status).toBe("pass");
    expect((await run(hold(4300))).outcomes["reset-button"]).toMatchObject(failing("held_ms is 4300"));
    const noRelease = edit(/held_ms=/, null);
    expect((await run(noRelease)).outcomes["reset-button"]).toMatchObject(failing("no button state=released"));
    const early = edit(/held_ms=/, "panelator reset source=button nvs=ok storage=ok");
    expect((await run(early)).outcomes["reset-button"]).toMatchObject(failing("no button state=released"));
    expect((await run(edit(/reset source=button/, null))).outcomes["reset-button"]).toMatchObject(failing("no reset source=button"));
    const kept = edit(/identity state=created key=0123/, "panelator identity state=created key=fedcba9876543210", 1);
    expect((await run(kept)).outcomes["reset-button"]).toMatchObject(failing("not a new key"));
    expect((await run(edit(/portal state=up/, null, 1))).outcomes["reset-button"]).toMatchObject(failing("no portal state=up line after the long hold"));
  });

  it("reset-button holds the wipe's stack margin (spec 438 AC-4)", async () => {
    const withStack = (to: string | null) => edit(/reset source=button/, to === null ? "panelator reset source=button nvs=ok storage=ok" : `panelator reset source=button nvs=ok storage=ok stack_min=${to}`);
    for (const ok of ["1536", "1024"]) expect((await run(withStack(ok))).outcomes["reset-button"]!.status).toBe("pass");
    expect((await run(withStack("1023"))).outcomes["reset-button"]).toMatchObject(failing("the wipe left stack_min=1023 bytes of the button task's stack, under 1024"));
    expect((await run(withStack(null))).outcomes["reset-button"]).toMatchObject(failing("the wipe left stack_min=none bytes of the button task's stack, under 1024"));
  });

  it("reset-button fails when the run cannot hold BOOT", async () => {
    expect((await run(boot(), { noHold: true })).outcomes["reset-button"]).toMatchObject(failing("cannot hold the BOOT button"));
  });

  it("writes the network configuration back after the last test whatever its outcome, and says so when it cannot", async () => {
    const failed = await run(edit(/reset source=button/, null));
    expect(failed.outcomes["reset-button"]!.status).toBe("fail");
    expect(failed.writes).toHaveLength(2);
    const skipped = await run(edit(/identity state=created/, null));
    expect(skipped.outcomes["reset-button"]!.status).toBe("skip");
    expect(skipped.writes).toHaveLength(1);
    const broken = await run(boot(), { failWrite: true });
    expect(broken.outcomes["reset-button"]).toMatchObject(failing("was not written back"));
  });

  it("skips all six with no relay rig", async () => {
    const { board } = await run(boot());
    delete (board as { relay?: BoardRelay }).relay;
    for (const test of suite.filter((t) => NAMES.includes(t.name))) expect(await test.run(board)).toMatchObject({ status: "skip" });
  });
});

describe("the BOOT hold (spec 235 AC-19)", () => {
  it("asserts DTR with RTS released, waits, then releases both, and never pulses RTS", async () => {
    const clock = new FakeClock();
    const sent: { command: string; at: number }[] = [];
    await holdBoot((command) => sent.push({ command, at: clock.t }), clock.sleep, 3000);
    expect(sent.map((s) => s.command)).toEqual([`${HOLD_LINES}\n`, `${RELEASE_LINES}\n`]);
    expect(sent[1]!.at - sent[0]!.at).toBe(3000);
    expect(HOLD_LINES).toBe("lines dtr=1 rts=0");
    expect(RELEASE_LINES).toBe("lines dtr=0 rts=0");
    expect(sent.some((s) => /rts=1/.test(s.command))).toBe(false);
  });

  it("releases both when the wait fails", async () => {
    const sent: string[] = [];
    await expect(holdBoot((c) => sent.push(c), async () => { throw new Error("stopped"); }, 1)).rejects.toThrow("stopped");
    expect(sent.at(-1)).toBe(`${RELEASE_LINES}\n`);
  });
});

describe("the stub's options (spec 235 AC-18, AC-19 d)", () => {
  const base = { certDir: "/c", host: "h", port: 1, downRate: 0, downSize: 1 };
  it("passes each option and none by default", () => {
    expect(serveArgs(base)).not.toContain("--challenge");
    const args = serveArgs({ ...base, challenge: true, claimCode: "ABCD-2345" });
    expect(args.slice(-3)).toEqual(["--challenge", "--claim-code", "ABCD-2345"]);
    expect(serveArgs({ ...base, challenge: true, claimedName: "HIL board" }).slice(-2)).toEqual(["--claimed-name", "HIL board"]);
    expect(serveArgs({ ...base, challenge: true, factoryReset: true }).slice(-1)).toEqual(["--factory-reset"]);
  });
});

describe("the provisioning lines (spec 235 AC-14)", () => {
  it("parses each form and refuses the others", () => {
    expect(parseIdentity("panelator identity state=created key=0123456789abcdef")).toEqual({ state: "created", key: "0123456789abcdef" });
    expect(parseIdentity("panelator identity state=replaced key=0123456789abcdef")).toEqual({ state: "replaced", key: "0123456789abcdef" });
    expect(parseIdentity("panelator identity state=failed")).toEqual({ state: "failed" });
    expect(parseIdentity("panelator identity state=created key=0123")).toBeNull();
    expect(parseAuth("panelator auth key=0123456789abcdef bytes=65")).toEqual({ key: "0123456789abcdef", bytes: 65 });
    expect(parseAuth("panelator auth state=no-key")).toEqual({ state: "no-key" });
    expect(parseAuth("panelator auth key=xyz bytes=65")).toBeNull();
    expect(parseMessage("panelator message type=claim_code state=refused reason=limit")).toEqual({ type: "claim_code", reason: "limit" });
    expect(parseMessage("panelator message type=hello state=refused reason=limit")).toBeNull();
    expect(parseClaim("panelator claim state=code")).toBe("code");
    expect(parseClaim("panelator claim state=claimed")).toBe("claimed");
    expect(parseClaim("panelator claim state=other")).toBeNull();
    expect(parsePortal("panelator portal state=up ssid=panelator-a1b2")).toEqual({ state: "up", ssid: "panelator-a1b2" });
    expect(parsePortal("panelator portal state=failed step=dns")).toEqual({ state: "failed", step: "dns" });
    expect(parsePortal("panelator portal state=done")).toEqual({ state: "done" });
    expect(parsePortal("panelator portal state=save-failed")).toEqual({ state: "save-failed" });
    expect(parsePortal("panelator portal state=join-failed reason=not-found")).toEqual({ state: "join-failed", reason: "not-found" });
    expect(parsePortal("panelator portal state=join-failed reason=x")).toBeNull();
    for (const s of ["none", "portal", "code", "claimed", "reset"]) expect(parseSetup(`panelator setup screen=${s}`)).toBe(s);
    expect(parseSetup("panelator setup screen=other")).toBeNull();
    expect(parseButton("panelator button state=held")).toEqual({ state: "held" });
    expect(parseButton("panelator button state=released held_ms=3010")).toEqual({ state: "released", held_ms: 3010 });
    expect(parseButton("panelator button state=released")).toBeNull();
    expect(parseReset("panelator reset source=button nvs=ok storage=none")).toEqual({ source: "button", nvs: "ok", storage: "none", stack_min: null });
    expect(parseReset("panelator reset source=relay nvs=ok storage=ok stack_min=1536")).toEqual({ source: "relay", nvs: "ok", storage: "ok", stack_min: 1536 });
    expect(parseReset("panelator reset source=relay nvs=ok storage=ok stack_min=x")).toBeNull();
    expect(parseReset("panelator reset source=relay nvs=ok storage=ok stack_min=12x")).toBeNull();
    expect(parseReset("panelator reset source=other nvs=ok storage=ok")).toBeNull();
  });

  it("reads setup and msg_refused from a status line, and neither from an older one", () => {
    const line = netStatus(SHA, 5, { setup: "claimed" });
    expect(parseStatus(line)).toMatchObject({ setup: "claimed", msg_refused: 0 });
    expect(parseStatus(netStatus(SHA, 5))).not.toHaveProperty("setup");
    expect(parseStatus(`${netStatus(SHA, 5)} setup=bogus msg_refused=3`)).toMatchObject({ msg_refused: 3 });
    expect(parseStatus(`${netStatus(SHA, 5)} setup=bogus`)).not.toHaveProperty("setup");
  });
});
