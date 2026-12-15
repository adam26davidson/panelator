// The equipment of the end-to-end test (spec 246 AC-10): the frame dump, the text and QR readers, the scene, the CA, the
// portal driver and the backend runner, each with fakes.
import { createHash } from "node:crypto";
import { existsSync, writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startBackend, type ApiCall, type Proc } from "../src/backend-runner.ts";
import { LiveBoard, Log } from "../src/board.ts";
import { assembleDump, DUMP_HEADER, parseHeader, withhold, withheldLine } from "../src/dump.ts";
import { readFrame } from "../src/frame-reader.ts";
import { decodePng, encodePng, firstDifference, type Frame } from "../src/png.ts";
import { checkRigHost, portalDriver, type Http } from "../src/portal.ts";
import type { Run, RunResult } from "../src/proc.ts";
import { readQr } from "../src/qr.ts";
import { checkRigCa, ensureRigCa, RIG_CA_COMMAND } from "../src/rig-ca.ts";
import { sceneFor } from "../src/screen-scene.ts";
import { drawSetupText, parseBdf, readSetupText, spleen } from "../src/setup-text.ts";
import type { SerialSession } from "../src/serial.ts";
import { dumpLines } from "./dump-lines.ts";
import { config, FakeClock, SHA } from "./fakes.ts";

const here = new URL(".", import.meta.url).pathname;
const repo = join(here, "../../..");

const portalFrame = (): Frame => ({ width: 128, height: 64, data: new Uint8Array(readFileSync(join(here, "fixtures/portal-frame.rgb"))) });
const gradient = (): Frame => ({ width: 16, height: 8, data: Uint8Array.from({ length: 16 * 8 * 3 }, (_, i) => (i * 7) & 255) });

/** A live board whose console answers the dump request with `reply`. */
async function boardReplying(reply: (request: string) => string[]) {
  const clock = new FakeClock();
  const queue: string[] = [];
  const log = new Log();
  const session: SerialSession = {
    async nextLine(ms) {
      if (queue.length === 0) {
        clock.t += ms;
        return null;
      }
      return queue.shift()!;
    },
    async close() {},
  };
  const board = new LiveBoard(session, clock, log, SHA, config, "interp", undefined, { writeLine: async (l) => void queue.push(...reply(l)) });
  return { board, log };
}

describe("the frame dump (spec 246 AC-3, AC-4 b)", () => {
  it("reassembles a dump and returns the frame and its header", async () => {
    const frame = gradient();
    const { board } = await boardReplying(() => dumpLines(frame, { unix_ms: 1700000000123, offset_s: 3600 }));
    const dump = await readFrame(board, 5);
    expect(dump.frame).toEqual(frame);
    expect(dump.header).toMatchObject({ id: 1, width: 16, height: 8, unix_ms: 1700000000123, offset_s: 3600, setup: "none", parts: 3 });
  });

  it("names a missing part, a bad hash, a wrong length, a refusal and no dump", async () => {
    const frame = gradient();
    await expect(readFrame((await boardReplying(() => dumpLines(frame, { drop: 2 }))).board, 5)).rejects.toThrow("missing part 2 of 3");
    await expect(readFrame((await boardReplying(() => dumpLines(frame, { sha: "0".repeat(64) }))).board, 5)).rejects.toThrow("does not match its sha256");
    const short = dumpLines(frame).slice(0, 3);
    short[0] = short[0]!.replace("parts=3", "parts=2");
    await expect(readFrame((await boardReplying(() => short)).board, 5)).rejects.toThrow("holds 288 bytes, not 384");
    await expect(readFrame((await boardReplying(() => ["panelator frame-dump state=busy"])).board, 5)).rejects.toThrow("state=busy");
    await expect(readFrame((await boardReplying(() => ["panelator frame-dump state=no-memory"])).board, 5)).rejects.toThrow("state=no-memory");
    await expect(readFrame((await boardReplying(() => [])).board, 5)).rejects.toThrow("no frame dump within 5 s");
  });

  it("withholds every dump line from the log and from a text", async () => {
    const lines = dumpLines(gradient(), { id: 4 });
    const { board, log } = await boardReplying(() => lines);
    await readFrame(board, 5);
    expect(log.text()).not.toContain("data=");
    expect(log.text()).not.toContain("sha256=");
    expect(log.text().split("\n").filter(Boolean)).toEqual(["panelator frame-dump id=4 (withheld)"]);
    expect(withhold(`a\n${lines.join("\n")}\nb`)).toBe("a\npanelator frame-dump id=4 (withheld)\nb");
    // A second dump is a second line.
    expect(withhold(`${lines.join("\n")}\n${dumpLines(portalFrame(), { id: 5 }).join("\n")}`)).toBe("panelator frame-dump id=4 (withheld)\npanelator frame-dump id=5 (withheld)");
    expect(withheldLine("panelator frame-dump state=busy")).toBe("panelator frame-dump state=busy");
    expect(DUMP_HEADER.test(lines[0]!)).toBe(true);
    expect(parseHeader(lines[0]!)?.parts).toBe(3);
    expect(() => assembleDump(parseHeader(lines[0]!)!, lines.slice(0, 2))).toThrow("missing part 2");
  });
});

describe("the text reader (spec 246 AC-4 c)", () => {
  const code = "0123-456789ABCDEFGHJKMNPQRSTVWXYZ".slice(0, 9);
  it("reads every Crockford symbol and the hyphen off frames drawn from the font", () => {
    const symbols = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    for (let i = 0; i < symbols.length; i += 8) {
      const text = `${symbols.slice(i, i + 4)}-${symbols.slice(i + 4, i + 8)}`;
      expect(readSetupText(drawSetupText(text, 128, 64), 9)).toBe(text);
    }
    expect(readSetupText(drawSetupText(code, 128, 64), 9)).toBe(code);
  });

  it("parses the font's glyphs from the BDF", () => {
    const glyphs = spleen();
    expect(glyphs.size).toBe(95);
    expect(glyphs.get(" ")!.every((r) => r === 0)).toBe(true);
    expect(parseBdf("FONTBOUNDINGBOX 8 16 0 -4\nSTARTCHAR a\nENCODING 97\nBBX 8 16 0 -4\nBITMAP\n80\nENDCHAR\n").get("a")![0]).toBe(0x80);
  });

  it("fails on a wrong glyph, a lit pixel outside the text and a pixel that is not white or black", () => {
    const frame = drawSetupText("ABCD-2345", 128, 64);
    const wrong = { ...frame, data: Uint8Array.from(frame.data) };
    // The cell of the first letter: a lit pixel more than the glyph has.
    const x0 = Math.floor((128 - 72) / 2);
    const y0 = 24;
    wrong.data.fill(255, (y0 * 128 + x0 + 7) * 3, (y0 * 128 + x0 + 7) * 3 + 3);
    expect(() => readSetupText(wrong, 9)).toThrow("cell 1 matches 0 glyphs");
    const outside = { ...frame, data: Uint8Array.from(frame.data) };
    outside.data.fill(255, 0, 3);
    expect(() => readSetupText(outside, 9)).toThrow("a pixel outside the text is lit at 0,0");
    const grey = { ...frame, data: Uint8Array.from(frame.data) };
    grey.data.fill(128, 3, 6);
    expect(() => readSetupText(grey, 9)).toThrow("neither white nor black");
    expect(() => readSetupText(frame, 17)).toThrow("do not fit");
  });
});

describe("the QR reader (spec 246 AC-4 d)", () => {
  it("decodes the portal frame the firmware draws", () => {
    expect(readQr(portalFrame())).toBe("WIFI:T:WPA;S:panelator-a1b2;P:K7M2QX4P;;");
  });
  it("reads nothing off a black frame", () => {
    expect(readQr({ width: 128, height: 64, data: new Uint8Array(128 * 64 * 3) })).toBeNull();
  });
});

describe("PNG frames", () => {
  it("round-trips and finds the first differing pixel", () => {
    const a = gradient();
    expect(decodePng(encodePng(a))).toEqual(a);
    const b = { ...a, data: Uint8Array.from(a.data) };
    b.data[(2 * 16 + 5) * 3 + 1] ^= 0xff;
    expect(firstDifference(a, a)).toBeNull();
    expect(firstDifference(a, b)).toMatchObject({ x: 5, y: 2 });
  });
});

describe("the scene of a screen (spec 246 AC-9, spec 242)", () => {
  const vectors = JSON.parse(readFileSync(join(repo, "sdk/conformance/screen-scene/vectors.json"), "utf8")) as {
    cases: { name: string; screen: string; table: { namespace: string; name: string; version: string; module: string }[]; panel: { width: number; height: number }; placements: { module: string; config: string }[]; missing: string[] }[];
  };
  for (const c of vectors.cases.filter((v) => v.missing.length > 0)) {
    it(`refuses the vector ${c.name}, whose widgets have no row`, () => {
      const screen = JSON.parse(readFileSync(join(repo, `schemas/product/fixtures/screen-config-${c.screen}.json`), "utf8"));
      expect(() => sceneFor(screen, c.table, { unix_ms: 0, offset_s: 0 })).toThrow("no module for widget");
    });
  }
  for (const c of vectors.cases.filter((v) => v.missing.length === 0)) {
    it(`maps the vector ${c.name} as the vectors have it`, () => {
      const screen = JSON.parse(readFileSync(join(repo, `schemas/product/fixtures/screen-config-${c.screen}.json`), "utf8"));
      const scene = sceneFor(screen, c.table, { unix_ms: 5, offset_s: -60 });
      expect(scene.panel).toEqual(c.panel);
      expect(scene.placements.map(({ seed, config: cfg, ...rest }) => ({ ...rest, config: JSON.stringify(cfg) }))).toEqual(c.placements);
      expect(scene).toMatchObject({ start_unix_ms: 5, utc_offset_s: -60, ticks: [0], assets: [] });
    });
  }
  it("is the clock at the board's time with the one tick 0, and refuses a widget with no module", () => {
    const clock = JSON.parse(readFileSync(join(here, "../screens/clock.json"), "utf8")) as { placements: never[] };
    const screen = { panel: { width: 128, height: 64 }, placements: clock.placements };
    const scene = sceneFor(screen, [{ namespace: "panelator", name: "clock", version: "0.1.0", module: "clock" }], { unix_ms: 1700000000123, offset_s: 3600 });
    expect(scene.placements).toEqual([{ module: "clock", x: 0, y: 0, width: 64, height: 32, z: 0, opacity: 255, config: {}, seed: 1 }]);
    expect(scene.start_unix_ms).toBe(1700000000123);
    expect(() => sceneFor(screen, [], { unix_ms: 0, offset_s: 0 })).toThrow("no module for widget panelator/clock");
  });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });

describe("the rig CA (spec 246 AC-2)", () => {
  it("never makes a key again where one exists", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hil-ca-"));
    writeFileSync(join(dir, "ca.key"), "KEY");
    const commands: string[][] = [];
    await ensureRigCa(async (_cmd, args) => {
      commands.push(args);
      if (args[0] === "req") writeFileSync(join(dir, "ca.pem"), "PEM");
      return ok();
    }, dir);
    expect(commands.map((c) => c[0])).toEqual(["req"]);
    expect(readFileSync(join(dir, "ca.key"), "utf8")).toBe("KEY");
  });

  it("fails naming the command when the key is missing or is not the committed certificate's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hil-ca-"));
    await expect(checkRigCa(async () => ok(), dir)).rejects.toThrow(RIG_CA_COMMAND);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "ca.key"), "k");
    const run: Run = async (_c, args) => ok(args.includes("-pubout") ? "A" : "B");
    await expect(checkRigCa(run, dir)).rejects.toThrow(RIG_CA_COMMAND);
    await expect(checkRigCa(async () => ok("SAME"), dir)).resolves.toBeUndefined();
  });
});

describe("the portal driver (spec 246 AC-4 e, AC-6)", () => {
  function driver(over: { failAt?: string; busy?: boolean; listedAt?: number; scanSeconds?: number } = {}) {
    const commands: string[][] = [];
    let lists = 0;
    let t = 0;
    const run: Run = async (cmd, args) => {
      commands.push([cmd, ...args]);
      if (over.failAt && args.includes(over.failAt)) return { code: 4, stdout: "", stderr: "Error: Not authorized\nto control networking.\n" };
      if (args.includes("SSID")) return ok(++lists >= (over.listedAt ?? 1) ? "rig\npanelator-a1b2\nn\n" : "rig\n");
      if (args.includes("DEVICE,STATE")) return ok(over.busy ? "wlan1:connected\nwlan0:connected\n" : "wlan1:disconnected\nwlan0:connected\n");
      if (args.includes("IP4.ADDRESS")) return ok("192.168.4.2/24\n");
      return ok();
    };
    const requests: unknown[] = [];
    const http: Http = async (r) => {
      requests.push(r);
      return { status: 200, headers: {}, body: "" };
    };
    let dir = "";
    const tmp = () => (dir = mkdtempSync(join(tmpdir(), "hil-portal-test-")));
    const options = { scanSeconds: over.scanSeconds ?? 10, tmp, now: () => t, sleep: async (ms: number) => void (t += ms) };
    return { portal: portalDriver(run, http, "wlan1", options), commands, requests, dir: () => dir };
  }

  it("joins on its own connection bound to the interface, with the password in a file and never on a command line", async () => {
    const d = driver();
    await d.portal.join("panelator-a1b2", "K7M2QX4P");
    const add = d.commands.find((c) => c.includes("add"))!;
    expect(add).toEqual(expect.arrayContaining(["ifname", "wlan1", "connection.interface-name", "wlan1", "connection.autoconnect", "no", "ipv4.never-default", "yes", "ipv4.ignore-auto-dns", "yes", "ipv6.method", "disabled"]));
    expect(d.commands.flat().join(" ")).not.toContain("K7M2QX4P");
    const up = d.commands.find((c) => c.includes("up"))!;
    const file = up[up.indexOf("passwd-file") + 1]!;
    expect(readFileSync(file, "utf8")).toBe("802-11-wireless-security.psk:K7M2QX4P\n");
    await d.portal.get("/generate_204");
    await d.portal.post("/", { ssid: "x" });
    expect(d.requests).toEqual([
      { method: "GET", path: "/generate_204", localAddress: "192.168.4.2" },
      { method: "POST", path: "/", localAddress: "192.168.4.2", form: { ssid: "x" } },
    ]);
    await d.portal.leave();
    expect(existsSync(file)).toBe(false);
    expect(d.commands.slice(-2)).toEqual([["nmcli", "connection", "down", "id", "panelator-hil-portal"], ["nmcli", "connection", "delete", "id", "panelator-hil-portal"]]);
    const before = d.commands.length;
    await d.portal.leave();
    expect(d.commands.length).toBe(before);
  });

  it("adds the radio's view to a failed join: the signal, the channel and the kernel's authentication lines, MACs masked", async () => {
    const commands: string[][] = [];
    const run: Run = async (cmd, args) => {
      commands.push([cmd, ...args]);
      if (args.includes("up")) return { code: 4, stdout: "", stderr: "Error: Connection activation failed" };
      if (args.includes("SSID,SIGNAL,CHAN")) return ok("panelator-a1b2:71:1\n");
      if (cmd === "journalctl") return ok("wlan1: send auth to 3c:0f:02:d7:9c:cd (try 3/3)\nwlan0: authenticate\nwlan1: authentication with 3c:0f:02:d7:9c:cd timed out\n");
      if (args.includes("SSID")) return ok("panelator-a1b2\n");
      if (args.includes("DEVICE,STATE")) return ok("wlan1:disconnected\n");
      return ok();
    };
    const portal = portalDriver(run, async () => ({ status: 200, headers: {}, body: "" }), "wlan1", { scanSeconds: 5, now: () => 0, sleep: async () => {} });
    const error = await portal.join("panelator-a1b2", "K7M2QX4P").catch((e: Error) => e);
    expect((error as Error).message).toContain("seen signal:chan=71:1");
    expect((error as Error).message).toContain("wlan1: authentication with <mac> timed out");
    expect((error as Error).message).not.toContain("3c:0f");
    expect((error as Error).message).not.toContain("wlan0");
    await portal.leave();
  });

  it("touches no other interface and refuses one that holds an active connection, deleting nothing it did not create", async () => {
    const d = driver({ busy: true });
    await expect(d.portal.join("n", "p")).rejects.toThrow("wlan1 holds an active connection");
    await d.portal.leave();
    expect(d.commands.filter((c) => c.includes("delete") || c.includes("down"))).toEqual([]);
    expect(driver().commands.flat().filter((a) => a === "wlan0")).toEqual([]);
  });

  const verbs = (commands: string[][]) => commands.map((c) => ["rescan", "list", "add", "up"].find((v) => c.includes(v))).filter(Boolean);

  it("scans before it joins, asking again until the access point is listed", async () => {
    const d = driver({ listedAt: 2 });
    await d.portal.join("panelator-a1b2", "K7M2QX4P");
    expect(verbs(d.commands)).toEqual(["rescan", "list", "rescan", "list", "add", "up"]);
    expect(d.commands.filter((c) => c.includes("rescan"))[0]).toEqual(["nmcli", "device", "wifi", "rescan", "ifname", "wlan1"]);
  });

  it("fails naming the scan step when the access point is never listed, and joins nothing", async () => {
    const d = driver({ listedAt: 99, scanSeconds: 4 });
    await expect(d.portal.join("panelator-a1b2", "K7M2QX4P")).rejects.toThrow("scan: panelator-a1b2 was not listed on wlan1 within 4 s");
    await d.portal.leave();
    expect(verbs(d.commands)).not.toContain("add");
    const refused = driver({ failAt: "rescan", listedAt: 99, scanSeconds: 2 });
    await expect(refused.portal.join("panelator-a1b2", "K7M2QX4P")).rejects.toThrow("nmcli device wifi rescan exited 4: Error: Not authorized to control networking.");
  });

  it("leaves and removes what it made after each failing step, naming the step, the subcommand, the code and nmcli's text", async () => {
    for (const [failAt, subcommand] of [["add", "connection add"], ["up", "connection up"], ["IP4.ADDRESS", "device show"]] as const) {
      const d = driver({ failAt });
      const error = await d.portal.join("panelator-a1b2", "PASSWORD1").catch((e: Error) => e);
      // A failed `connection up` carries the radio's view after the nmcli text (the next test).
      expect((error as Error).message).toMatch(new RegExp(`^join: nmcli ${subcommand} exited 4: Error: Not authorized to control networking\\.( \\[seen .*\\])?$`));
      expect((error as Error).message).not.toContain("PASSWORD1");
      await d.portal.leave();
      expect(d.commands.some((c) => c.includes("delete"))).toBe(true);
      if (d.dir()) expect(existsSync(d.dir())).toBe(false);
    }
  });

  it("refuses a rig host in 192.168.4.0/24", () => {
    expect(() => checkRigHost("192.168.4.20")).toThrow("192.168.4.0/24");
    expect(() => checkRigHost("192.168.7.20")).not.toThrow();
  });
});

describe("the backend runner (spec 246 AC-4 f)", () => {
  const compose = "services:\n  postgres:\n    image: postgres:19.0-alpine@sha256:abc\n";
  function rig(over: { never?: boolean; dbFails?: boolean } = {}) {
    const commands: { cmd: string; args: string[]; env?: Record<string, string> }[] = [];
    const run: Run = async (cmd, args, options) => {
      commands.push({ cmd, args, env: options?.env });
      if (over.dbFails && args[0] === "run") return { code: 1, stdout: "", stderr: "no" };
      if (args[0] === "run") return ok("c0ffee\n");
      if (args[0] === "port") return ok("127.0.0.1:49170\n");
      return ok();
    };
    const spawned: { cmd: string; args: string[]; kills: string[] }[] = [];
    let onErr: (l: string) => void = () => {};
    const spawn = (cmd: string, args: string[]): Proc => {
      const record = { cmd, args, kills: [] as string[] };
      spawned.push(record);
      return {
        onStdout: (cb) => {
          if (!over.never) setTimeout(() => cb('{"event":"listening","addr":"x","tls":true}'), 0);
        },
        onStderr: (cb) => {
          onErr = cb;
        },
        kill: (s) => void record.kills.push(s),
        exited: async () => true,
      };
    };
    const api: ApiCall = async () => ({ status: 200, headers: {}, body: null });
    const options = { binary: "/b/panelator-backend", composeFile: "/c.yaml", host: "192.168.7.20", port: 8443, cert: "/c/server.pem", key: "/c/server.key", ca: "CA", listenSeconds: 1 };
    const start = () => startBackend(run, options, { spawn, api, name: "pg-test", password: "DBPASS", readCompose: () => compose, wait: async () => {} });
    return { commands, spawned, start, err: (l: string) => onErr(l) };
  }

  it("starts Postgres in a tmpfs on a free loopback port and the backend in local mail mode", async () => {
    const r = rig();
    const backend = await r.start();
    const docker = r.commands.find((c) => c.args[0] === "run")!;
    expect(docker.args).toEqual(expect.arrayContaining(["--tmpfs", "/var/lib/postgresql:rw", "127.0.0.1::5432", "postgres:19.0-alpine@sha256:abc"]));
    expect(docker.args.join(" ")).not.toContain("DBPASS");
    expect(docker.env).toEqual({ POSTGRES_PASSWORD: "DBPASS" });
    expect(r.spawned[0]!.args).toEqual([
      "serve", "--database-url", "postgres://panelator:DBPASS@127.0.0.1:49170/panelator", "--listen", "192.168.7.20:8443", "--tls-cert", "/c/server.pem", "--tls-key", "/c/server.key", "--public-url", "https://192.168.7.20:8443",
    ]);
    expect(r.spawned[0]!.args).not.toContain("--smtp-url");
    await backend.stop();
    await backend.stop();
    expect(r.spawned[0]!.kills).toEqual(["SIGTERM"]);
    expect(r.commands.filter((c) => c.args[0] === "rm").map((c) => c.args)).toEqual([["rm", "-f", "-v", "c0ffee"]]);
  });

  it("reads the login link's token and keeps the link, the address and the password out of its lines", async () => {
    const r = rig();
    const backend = await r.start();
    const waiting = backend.loginToken("hil@example.com", 2);
    r.err("WARN login link for hil@example.com: https://192.168.7.20:8443/login/email#token=abc_DEF-123");
    r.err("INFO served GET from 192.168.7.20 with DBPASS");
    r.err("INFO the store is ready");
    expect(await waiting).toBe("abc_DEF-123");
    expect(backend.logLines()).toEqual(["INFO the store is ready"]);
    await backend.stop();
  });

  it("stops the backend and removes the container when the listening event never comes or the database fails", async () => {
    const never = rig({ never: true });
    await expect(never.start()).rejects.toThrow("did not print its listening event within 1 s");
    expect(never.spawned[0]!.kills).toContain("SIGTERM");
    expect(never.commands.some((c) => c.args[0] === "rm")).toBe(true);
    const bad = rig({ dbFails: true });
    await expect(bad.start()).rejects.toThrow("could not start Postgres");
    // No id was given, so there is no container of its own to remove.
    expect(bad.commands.some((c) => c.args[0] === "rm")).toBe(false);
    expect(bad.spawned).toHaveLength(0);
  });
});
