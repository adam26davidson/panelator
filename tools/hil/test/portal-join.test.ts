// portal-join (spec 294 AC-6, AC-7): the required join and the two requests, with the harness's fakes.
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import type { Frame } from "../src/frame.ts";
import type { PortalRequests } from "../src/portal.ts";
import { portalJoin } from "../src/suite/portal-join.ts";
import { suite } from "../src/suite/index.ts";
import { results } from "../src/suite/provisioning.ts";
import { config, FakeClock, FakeNm, FakeSerial, NET, panelLine, portalFrame, PORTAL_PASSWORD, provisioning, SHA, type NmOptions } from "./fakes.ts";

const CLIENT = "panelator portal-diag client=joined aid=1 stations=1";
const LEFT = "panelator portal-diag client=left aid=1 stations=0";
const MAC = "aa:bb:cc:dd:ee:ff";
const good: PortalRequests = { page: { status: 200, failed: [] }, redirect: { status: 302, failed: [] } };

interface Over {
  nm?: NmOptions;
  noDiag?: boolean;
  during?: string[];
  after?: string[];
  requests?: PortalRequests | (() => Promise<PortalRequests>);
  screen?: "pass" | "fail" | "skip";
  relay?: boolean;
  host?: string;
  mutate?: (lines: string[]) => string[];
  /** The frame the dump is answered with; null answers no dump. */
  frame?: Frame | null;
  probe?: string[];
}

async function scenario(over: Over = {}) {
  const clock = new FakeClock();
  const portal = provisioning(SHA).portal.filter((l) => l !== "reboot" && !(over.noDiag && l.includes("portal-diag")));
  let lines = [panelLine(), "panelator reset source=button nvs=ok storage=ok", ...portal, `panelator status sha=${SHA} uptime_s=40 resets=0 free_heap=1 free_psram=1 frames=1 late=0 fps=60.00 frame_us_max=1`];
  if (over.mutate) lines = over.mutate(lines);
  const serial = new FakeSerial(clock, [lines]);
  serial.frame = over.frame === null ? undefined : (over.frame ?? portalFrame());
  const session = await serial.open("p", { reset: true });
  const log = new Log();
  const nm = new FakeNm({ device: true, ...over.nm,
    onPortalUp: () => serial.inject(...(over.during ?? [CLIENT])),
    onPortalDown: () => serial.inject(...(over.after ?? [LEFT])),
    onProbeUp: () => serial.inject(...(over.probe ?? [])),
  });
  let written = 0;
  const board = new LiveBoard(session, clock, log, SHA, config, "interp", undefined, {
    holdBoot: (ms) => session.holdBoot!(ms),
    writeLine: (l) => session.write!(l),
    writeNetwork: async () => void written++,
  });
  board.commands = nm.run;
  board.wait = clock.sleep;
  const asked: { localAddress: string; seconds: number }[] = [];
  board.requests = async (target) => {
    asked.push({ localAddress: target.localAddress, seconds: target.seconds });
    return typeof over.requests === "function" ? over.requests() : (over.requests ?? good);
  };
  if (over.relay !== false) board.relay = { host: over.host ?? NET.host, port: NET.port, wifi: { ssid: NET.ssid, psk: NET.psk } } as unknown as BoardRelay;
  results.set(board, new Map([["portal-screen", over.screen ?? "pass"]]));
  await board.waitForLine(/panelator reset source=button/, 100);
  const outcome = await portalJoin.run(board);
  return { outcome, nm, log, board, serial, asked, written: () => written };
}
type R = Awaited<ReturnType<typeof scenario>>;
const msg = (r: R): string => (r.outcome as { message?: string }).message ?? "";
const published = (r: R): string => `${JSON.stringify(r.outcome)}\n${r.log.text()}`;
const noLeak = (r: R): void => {
  const text = published(r);
  for (const bad of [PORTAL_PASSWORD, NET.psk, NET.ssid, "data=", "sha256=", MAC, "<form", "192.168.4.2"]) expect(text).not.toContain(bad);
  expect(text).not.toMatch(/([0-9a-f]{2}:){5}[0-9a-f]{2}/i);
};
const heapAfterOpening = (lines: string[], extra: string[]): string[] => {
  const at = lines.findIndex((l) => l.includes("portal-diag heap"));
  return [...lines.slice(0, at + 1), ...extra, ...lines.slice(at + 1)];
};

describe("portal-join (spec 294 AC-6)", () => {
  it("runs after portal-screen, before the end-to-end test", () => {
    expect(suite.slice(-4, -1).map((t) => t.name)).toEqual(["portal-screen", "portal-join", "provision-claim-push"]);
  });

  it("passes with the join, both requests and the board's side, and writes the network back", async () => {
    const r = await scenario();
    expect(r.outcome.status, msg(r)).toBe("pass");
    expect(msg(r)).toContain("portal ssid=panelator-a1b2");
    expect(msg(r)).toContain("join=ok");
    expect(msg(r)).toContain("page=200 redirect=302");
    expect(msg(r)).toContain("client=joined x1 client=left x1");
    expect(msg(r)).toContain("refused=0");
    expect(msg(r)).toContain("lowest internal=89000 dma=79000 largest=29000");
    expect(r.asked).toEqual([{ localAddress: "192.168.4.2", seconds: config.timeouts_s.portal }]);
    expect(r.serial.holds).toEqual([config.expected.provisioning.hold_long_s * 1000]);
    expect(r.written()).toBe(1);
    expect(r.nm.live.size).toBe(0);
    // The probe is made only after a failed join.
    expect(r.nm.calls.some((c) => c.some((a) => a.startsWith("panelator-hil-probe")))).toBe(false);
    noLeak(r);
  });

  it("passes without diagnostics, saying diag=off and judging neither client nor memory", async () => {
    const r = await scenario({ noDiag: true, during: [], after: [] });
    expect(r.outcome.status, msg(r)).toBe("pass");
    expect(msg(r)).toContain("diag=off");
    expect(msg(r)).not.toContain("lowest");
  });

  it("is skipped, doing nothing, when portal-screen did not pass or the run has no relay rig", async () => {
    for (const over of [{ screen: "fail" as const }, { screen: "skip" as const }]) {
      const r = await scenario(over);
      expect(r.outcome).toEqual({ status: "skip", message: "portal-screen did not pass" });
      expect(r.serial.holds).toEqual([]);
      expect(r.written()).toBe(0);
      expect(r.nm.calls).toEqual([]);
    }
    const none = await scenario({ relay: false });
    expect(none.outcome).toEqual({ status: "skip", message: "the run has no relay rig" });
    expect(none.written()).toBe(0);
  });

  it("removes a connection an interrupted run left, and its name only, before anything else", async () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const r = await scenario({ nm: { existing: [`panelator-hil-portal-${uuid}`, "Wired connection 1"] } });
    expect(r.outcome.status, msg(r)).toBe("pass");
    expect(r.nm.deleted).toContain(`panelator-hil-portal-${uuid}`);
    expect(r.nm.deleted).not.toContain("Wired connection 1");
    expect(r.nm.calls[0]).toEqual(["nmcli", "-t", "-f", "NAME", "connection", "show"]);
  });

  it("fails when the join is not tried, naming the reason, and still writes the network back", async () => {
    for (const [nm, host, reason] of [[{ device: false }, undefined, "no-device"], [{ busy: true }, undefined, "in-use"], [{}, "192.168.4.7", "rig-host"]] as const) {
      const r = await scenario({ nm, ...(host ? { host } : {}) });
      expect(r.outcome.status).toBe("fail");
      expect(msg(r)).toContain(`not-tried: the join is required and was not tried: ${reason}`);
      expect(r.nm.calls.some((c) => c[2] === "add")).toBe(false);
      expect(r.written()).toBe(1);
    }
  });

  it("fails a failed join with the adapter probe, the cause and the refusals, and cleans up", async () => {
    const alloc = "panelator portal-diag alloc refused=2 min=24 max=1640 caps=00000808";
    const r = await scenario({ nm: { portalError: `activation failed ${NET.ssid} ${MAC}` }, during: [alloc, "W (1) wifi:m f auth"] });
    expect(r.outcome.status).toBe("fail");
    expect(msg(r)).toMatch(/^join: the join failed/);
    expect(msg(r)).toContain("join=failed step=join");
    expect(msg(r)).toContain("adapter=joined chan=6");
    expect(msg(r)).toContain("cause=board reason=driver");
    expect(msg(r)).toContain("refused=2 min=24 max=1640 caps=00000808");
    expect(r.nm.calls.some((c) => c.some((a) => a.startsWith("panelator-hil-probe")))).toBe(true);
    expect(r.nm.live.size).toBe(0);
    expect(r.written()).toBe(1);
    noLeak(r);
  });

  it("quotes the first three driver lines of the activation, and none of the probe's", async () => {
    const warn = (n: number) => `W (${n}) wifi:warning-${n}`;
    const r = await scenario({ nm: { portalError: "activation failed" }, during: [warn(1), warn(2), warn(3), warn(4)], probe: [warn(9)] });
    expect(msg(r)).toContain(`driver lines 4 (${warn(1)} | ${warn(2)} | ${warn(3)}); cause=board reason=driver`);
    const quiet = await scenario({ nm: { portalError: "activation failed" }, during: [], probe: [warn(9)] });
    expect(msg(quiet)).toContain("driver lines 0; cause=board reason=silent");
  });

  it("fails at hold when the board does not report the held button or the reset", async () => {
    for (const gone of ["panelator button state=held", "panelator reset source=button"]) {
      // The scenario itself waits for a reset line, so only the one after the held button is taken out.
      const r = await scenario({ mutate: (l) => { const held = l.findIndex((x) => x.startsWith("panelator button state=held")); return l.filter((x, i) => !(i >= held && x.startsWith(gone))); } });
      expect(msg(r)).toMatch(/^hold: /);
      expect(r.written()).toBe(1);
    }
  });

  it("fails at dump when no frame is dumped, still giving the name, the refusals and the lowest heap", async () => {
    const alloc = "panelator portal-diag alloc refused=1 min=4096 max=4096 caps=00000804";
    const r = await scenario({ frame: null, mutate: (l) => l.flatMap((x) => (x.startsWith("panelator portal state=up") ? [x, alloc] : [x])) });
    expect(msg(r)).toMatch(/^dump: /);
    expect(msg(r)).toContain("portal ssid=panelator-a1b2; join=not-reached");
    expect(msg(r)).toContain("refused=1 min=4096 max=4096 caps=00000804");
    expect(msg(r)).toContain("lowest internal=89000 dma=79000 largest=29000");
    expect(r.written()).toBe(1);
    noLeak(r);
  });

  it("fails at qr when the code does not decode or names another network", async () => {
    const blank = await scenario({ frame: { width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) } });
    const other = await scenario({ mutate: (l) => l.map((x) => x.replace("ssid=panelator-a1b2", "ssid=panelator-ffff")) });
    for (const r of [blank, other]) {
      expect(msg(r)).toMatch(/^qr: /);
      expect(msg(r)).toContain("portal ssid=panelator-");
      expect(msg(r)).toContain("refused=0");
      expect(r.written()).toBe(1);
      noLeak(r);
    }
  });

  it("names what it could not remove after any failure", async () => {
    const page = await scenario({ nm: { deleteFails: true }, requests: { page: { status: 200, failed: ["form"] }, redirect: { status: 302, failed: [] } } });
    expect(msg(page)).toMatch(/^page: /);
    expect(msg(page)).toContain("could not remove what it created: the connection panelator-hil-portal-");
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const busy = await scenario({ nm: { deleteFails: true, busy: true, existing: [`panelator-hil-portal-${uuid}`] } });
    expect(msg(busy)).toMatch(/^not-tried: /);
    expect(msg(busy)).toContain(`the connection panelator-hil-portal-${uuid}`);
  });

  it("fails at scan when the access point is never listed", async () => {
    const r = await scenario({ nm: { portalFrom: Infinity } });
    expect(msg(r)).toMatch(/^scan: /);
    expect(r.written()).toBe(1);
  });

  it("fails at address when the interface holds none, makes no request and leaves", async () => {
    const r = await scenario({ nm: { address: null } });
    expect(msg(r)).toMatch(/^address: /);
    expect(r.asked).toEqual([]);
    expect(r.nm.live.size).toBe(0);
    expect(r.written()).toBe(1);
  });

  it("fails at page and at redirect, naming the checks and nothing of the body", async () => {
    const page = await scenario({ requests: { page: { status: 200, failed: ["content-type", "form"] }, redirect: { status: 302, failed: [] } } });
    expect(msg(page)).toMatch(/^page: GET \/ failed: content-type, form/);
    const redirect = await scenario({ requests: { page: { status: 200, failed: [] }, redirect: { status: 301, failed: ["status"] } } });
    expect(msg(redirect)).toMatch(/^redirect: GET \/generate_204 failed: status/);
    expect(msg(redirect)).toContain("page=200 redirect=301");
    expect(page.nm.live.size + redirect.nm.live.size).toBe(0);
    noLeak(page);
  });

  it("leaves even when the requests throw", async () => {
    const r = await scenario({ requests: async () => { throw new Error("socket"); } });
    expect(msg(r)).toMatch(/^page: socket/);
    expect(r.nm.live.size).toBe(0);
  });

  it("fails at client when no client=joined line was printed after the join began", async () => {
    const r = await scenario({ during: [], after: [] });
    expect(msg(r)).toMatch(/^client: /);
  });

  it("fails at memory on a heap line under the floor, and on an alloc line in the window's opening", async () => {
    const low = await scenario({ mutate: (l) => l.map((x) => x.replace("largest=29000", "largest=1000")) });
    expect(msg(low)).toMatch(/^memory: 1 heap line\(s\) have largest under 2048 \(lowest 1000\)/);
    expect(msg(low)).toContain("lowest internal=89000 dma=79000 largest=1000");
    const opening = await scenario({ mutate: (l) => heapAfterOpening(l, ["panelator portal-diag alloc refused=1 min=96 max=96 caps=00000804"]) });
    expect(msg(opening)).toMatch(/^memory: an alloc line was printed between the window's opening/);
    expect(msg(opening)).toContain("refused=1 min=96 max=96 caps=00000804");
  });

  it("reads the window from its opening heap line, which may come before the portal's up line", async () => {
    const openingFirst = (extra: string[]) => (l: string[]) =>
      l.flatMap((x) => (x.startsWith("panelator portal state=up") ? [...extra, x] : [x]));
    const heap = (largest: number) => `panelator portal-diag heap internal=90000 dma=80000 largest=${largest}`;
    const low = await scenario({ mutate: openingFirst([heap(1000)]) });
    expect(msg(low)).toMatch(/^memory: 1 heap line\(s\) have largest under 2048 \(lowest 1000\)/);
    expect(msg(low)).toContain("largest=1000");
    const refused = await scenario({ mutate: openingFirst([heap(30000), "panelator portal-diag alloc refused=1 min=96 max=96 caps=00000804"]) });
    expect(msg(refused)).toMatch(/^memory: an alloc line was printed between the window's opening/);
  });

  it("fails at secret, quoting no line, and at cleanup when the harness could not remove something", async () => {
    const secret = await scenario({ during: [CLIENT, `panelator note ${PORTAL_PASSWORD}`] });
    expect(msg(secret)).toMatch(/^secret: a line the board printed holds the portal's password\nportal ssid=panelator-a1b2; join=ok; page=200 redirect=302; /);
    expect(msg(secret)).toContain("lowest internal=89000 dma=79000 largest=29000");
    expect(msg(secret)).not.toContain("lines:");
    expect(secret.written()).toBe(1);
    noLeak(secret);
    const cleanup = await scenario({ nm: { deleteFails: true } });
    expect(msg(cleanup)).toMatch(/^cleanup: the harness could not remove what it created: /);
  });

  it("writes the network back after a failure in the board's own steps, and says which step", async () => {
    const r = await scenario({ mutate: (l) => l.filter((x) => !x.startsWith("panelator portal state=up")) });
    expect(r.outcome.status).toBe("fail");
    expect(msg(r)).toMatch(/^boot: /);
    expect(r.written()).toBe(1);
    noLeak(r);
  });
});
