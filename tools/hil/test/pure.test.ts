import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { parseBanner, parseStatus } from "../src/lines.ts";
import { acquireLock, LockTimeout, type Clock } from "../src/lock.ts";
import { readLastGood, storeLastGood, cacheDir } from "../src/last-good.ts";
import { netFilePath } from "../src/net-config.ts";
import { closeBefore, closeNetConfig, countPath, openBack, openNew, readCount, report, writeCount, type Count, type Loaded } from "../src/soak-count.ts";
import { findPort } from "../src/port.ts";
import { fitSummary, completeCheck, summaryOf, CheckError, type CheckApi } from "../src/check.ts";
import { loadConfig } from "../src/config.ts";
import { hostNote } from "../src/host-note.ts";
import { consoleMarker, CUT_LINE, cutLog, emptyBoard, fitResult, OUTPUT_LIMIT, schemaErrors, type HilResult } from "../src/result.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const tmp = () => mkdtempSync(join(tmpdir(), "hil-"));

describe("lines", () => {
  it("parses the banner", () => {
    expect(parseBanner(`panelator boot sha=${SHA} idf=v5.5.6 flash_mb=16 psram_mb=8 reset=poweron\r`)).toEqual({
      sha: SHA, idf: "v5.5.6", flash_mb: 16, psram_mb: 8, reset: "poweron",
    });
    expect(parseBanner("ESP-ROM:esp32s3-20210327")).toBeNull();
    expect(parseBanner(`panelator boot sha=${SHA} idf=v5.5.6 flash_mb=16 psram_mb=8`)).toBeNull();
  });
  it("parses the status line and tolerates fields added at its end", () => {
    const line = `panelator status sha=${SHA}-dirty uptime_s=15 resets=-1 free_heap=214000 free_psram=8300000`;
    expect(parseStatus(line)).toEqual({ sha: `${SHA}-dirty`, uptime_s: 15, resets: -1, free_heap: 214000, free_psram: 8300000 });
    expect(parseStatus(`${line} temp_c=41`)?.free_psram).toBe(8300000);
    expect(parseStatus("panelator status sha=x")).toBeNull();
  });
  it("reads free_internal and min_internal when both are there (spec 444 AC-2)", () => {
    const base = `panelator status sha=${SHA} uptime_s=15 resets=0 free_heap=1 free_psram=2 frames=900 late=0 fps=60.00 frame_us_max=700 frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0`;
    const tail = " relay_send_us_max=1 relay_read_us_max=2";
    expect(parseStatus(`${base}${tail} free_internal=18432 min_internal=12288`)).toMatchObject({ free_internal: 18432, min_internal: 12288, relay_read_us_max: 2 });
    expect(parseStatus(`${base} free_internal=1 min_internal=2 extra=3`)).toMatchObject({ free_internal: 1, min_internal: 2 });
    const older = parseStatus(`${base}${tail}`);
    expect(older).not.toHaveProperty("free_internal");
    expect(older).not.toHaveProperty("min_internal");
    expect(parseStatus(`${base} free_internal=1`)).not.toHaveProperty("free_internal");
  });
  it("reads the present's two fields by name after the runtime's (spec 183 AC-5)", () => {
    const older =
      `panelator status sha=${SHA} uptime_s=15 resets=0 free_heap=1 free_psram=2 frames=900 late=0 fps=60.00 frame_us_max=700` +
      " frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0";
    const last = parseStatus(`${older} present_us_max=640 flip_us_max=15600\r`);
    expect(last).toMatchObject({ stopped: 0, present_us_max: 640, flip_us_max: 15600 });
    const among = parseStatus(`${older} relay=up present_us_max=640 flip_us_max=15600 reconnects=2`);
    expect(among).toMatchObject({ stopped: 0, present_us_max: 640, flip_us_max: 15600 });
    const before = parseStatus(older);
    expect(before).toMatchObject({ frame_us_max: 700, stopped: 0 });
    expect(before).not.toHaveProperty("present_us_max");
    expect(before).not.toHaveProperty("flip_us_max");
    expect(parseStatus(`${older} xpresent_us_max=1 flip_us_max=2x`)).not.toHaveProperty("present_us_max");
    expect(parseStatus(`${older} xpresent_us_max=1 flip_us_max=2x`)).not.toHaveProperty("flip_us_max");
  });
});

describe("the result", () => {
  const ok = (): HilResult => ({
    outcome: "pass", kind: "pr", sha: SHA, run_id: 7,
    board: { status: "ok", firmware_sha: SHA, uptime_s: 3, resets: 0, free_heap: 1, free_psram: 2 },
    tests: [{ name: "boot-banner", status: "pass", duration_ms: 12 }], log: "x\n",
  });
  it("validates a result, and a board with null fields", () => {
    expect(schemaErrors(ok())).toBeNull();
    expect(schemaErrors({ ...ok(), outcome: "absent", board: emptyBoard("absent"), reason: "none" })).toBeNull();
  });
  it("rejects extra and missing fields", () => {
    expect(schemaErrors({ ...ok(), extra: 1 })).not.toBeNull();
    const { log: _log, ...rest } = ok();
    expect(schemaErrors(rest)).not.toBeNull();
    expect(schemaErrors({ ...ok(), outcome: "weird" })).not.toBeNull();
  });
  it("cuts the log to the tail, at a line boundary, within 32 KB", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `line ${i} ${"é".repeat(5)}`).join("\n") + "\n";
    const cut = cutLog(text);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(32768);
    expect(text.endsWith(cut)).toBe(true);
    expect(cut.startsWith("line ")).toBe(true);
    expect(schemaErrors({ ...ok(), log: cut })).toBeNull();
    expect(cutLog("short\n")).toBe("short\n");
    expect(cutLog("a\nb\nc\n", 3)).toBe("c\n");
  });
});

describe("findPort", () => {
  const base = { prefixes: ["usb-Espressif_", "usb-1a86_"], exists: () => true };
  it("uses PANELATOR_HIL_PORT, absent when it does not exist", () => {
    expect(findPort({ ...base, env: { PANELATOR_HIL_PORT: "/dev/ttyX" }, list: () => [] })).toEqual({ found: true, path: "/dev/ttyX" });
    const r = findPort({ ...base, exists: () => false, env: { PANELATOR_HIL_PORT: "/dev/ttyX" }, list: () => [] });
    expect(r.found).toBe(false);
  });
  it("finds the one configured entry and never touches the modem", () => {
    const r = findPort({ ...base, env: {}, list: () => ["usb-FIBOCOM_L850-if00", "usb-1a86_USB_Serial-if00-port0"] });
    expect(r).toEqual({ found: true, path: "/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0" });
  });
  it("is absent for none, and for several with the reason naming them", () => {
    expect(findPort({ ...base, env: {}, list: () => ["usb-FIBOCOM_x"] }).found).toBe(false);
    const r = findPort({ ...base, env: {}, list: () => ["usb-1a86_a", "usb-Espressif_b"] });
    expect(r.found).toBe(false);
    if (!r.found) expect(r.reason).toMatch(/usb-1a86_a.*usb-Espressif_b.*PANELATOR_HIL_PORT/);
    expect(findPort({ ...base, env: {}, list: () => { throw new Error("ENOENT"); } }).found).toBe(false);
  });
});

describe("the board lock", () => {
  function fakeClock(): Clock & { t: number } {
    const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
    return c;
  }
  it("is exclusive, released by its holder, and times out on a live holder", async () => {
    const path = join(tmp(), "board.lock");
    const alive = () => true;
    const release = await acquireLock(path, { timeoutMs: 1000, isAlive: alive, pid: 1, clock: fakeClock() });
    const clock = fakeClock();
    await expect(acquireLock(path, { timeoutMs: 15 * 60_000, isAlive: alive, pid: 2, clock })).rejects.toBeInstanceOf(LockTimeout);
    expect(clock.t).toBeGreaterThanOrEqual(15 * 60_000);
    release();
    expect(existsSync(path)).toBe(false);
    const again = await acquireLock(path, { timeoutMs: 1000, isAlive: alive, pid: 2, clock: fakeClock() });
    again();
  });
  it("takes over from a dead holder and from a lock older than the job timeout", async () => {
    const path = join(tmp(), "board.lock");
    writeFileSync(path, JSON.stringify({ pid: 99, at: 0 }));
    const r1 = await acquireLock(path, { timeoutMs: 1000, isAlive: () => false, pid: 5, clock: fakeClock() });
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(5);
    r1();
    writeFileSync(path, JSON.stringify({ pid: 99, at: 0 }));
    const clock = fakeClock();
    clock.t = 2 * 60 * 60_000;
    (await acquireLock(path, { timeoutMs: 1000, isAlive: () => true, pid: 6, clock }))();
    writeFileSync(path, "not json");
    (await acquireLock(path, { timeoutMs: 1000, isAlive: () => true, pid: 7, clock: fakeClock() }))();
  });
});

describe("the last-good image", () => {
  function build(): string {
    const dir = tmp();
    mkdirSync(join(dir, "bootloader"));
    writeFileSync(join(dir, "bootloader/bootloader.bin"), "b");
    writeFileSync(join(dir, "panelator.bin"), "app");
    writeFileSync(join(dir, "flasher_args.json"), JSON.stringify({
      flash_settings: { flash_mode: "dio", flash_size: "16MB", flash_freq: "80m" },
      flash_files: { "0x0": "bootloader/bootloader.bin", "0x10000": "panelator.bin" },
    }));
    return dir;
  }
  it("is absent before the first store, then stored and replaced whole", () => {
    const cache = tmp();
    expect(readLastGood(cache)).toBeNull();
    storeLastGood(cache, build(), SHA);
    const got = readLastGood(cache);
    expect(got?.commit).toBe(SHA);
    expect(readFileSync(join(got!.dir, "panelator.bin"), "utf8")).toBe("app");
    const second = build();
    writeFileSync(join(second, "panelator.bin"), "app2");
    storeLastGood(cache, second, "f".repeat(40));
    expect(readLastGood(cache)?.commit).toBe("f".repeat(40));
    expect(readFileSync(join(cache, "last-good/panelator.bin"), "utf8")).toBe("app2");
  });
  it("reads the cache from PANELATOR_HIL_CACHE", () => {
    expect(cacheDir({ PANELATOR_HIL_CACHE: "/x" })).toBe("/x");
  });
  it("refuses the home default under the test runner, and keeps it outside (spec 255 AC-9)", () => {
    expect(process.env.VITEST).toBeTruthy();
    expect(() => cacheDir({})).toThrow(/PANELATOR_HIL_CACHE/);
    expect(() => netFilePath({ HOME: "/home/u" })).toThrow(/PANELATOR_HIL_NET/);
    expect(netFilePath({ PANELATOR_HIL_NET: "/n" })).toBe("/n");
    vi.stubEnv("VITEST", undefined);
    try {
      expect(cacheDir({})).toMatch(/\.cache\/panelator-hil$/);
      expect(netFilePath({ HOME: "/home/u" })).toBe("/home/u/.config/panelator-hil/rig-net.json");
    } finally {
      vi.unstubAllEnvs();
    }
    expect(process.env.VITEST).toBeTruthy();
  });
});

const sample = (over: Partial<HilResult> = {}): HilResult => ({
  outcome: "pass", kind: "pr", sha: SHA, run_id: 1, board: emptyBoard("ok"),
  tests: [{ name: "boot-banner", status: "pass", duration_ms: 1 }], log: "", ...over,
});

describe("fitResult (spec 258 AC-2)", () => {
  it("returns a small result unchanged", () => {
    const r = sample({ log: "a\nb\n" });
    expect(fitResult(r)).toBe(r);
  });
  it("cuts an escaped log to a line-boundary tail so the JSON fits", () => {
    const line = "\u001b".repeat(10) + "\n";
    const log = line.repeat(Math.floor(30000 / line.length));
    expect(Buffer.byteLength(log)).toBeLessThan(32768);
    const r = sample({ log });
    expect(JSON.stringify(r).length).toBeGreaterThan(OUTPUT_LIMIT);
    const fitted = fitResult(r);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(OUTPUT_LIMIT);
    expect(schemaErrors(fitted)).toBeNull();
    expect(fitted.log.length).toBeGreaterThan(0);
    expect(fitted.log.startsWith(line)).toBe(true);
    expect(log.endsWith(fitted.log)).toBe(true);
  });
  it("becomes the harness failure when an empty log is still too long", () => {
    const before = { firmware_sha: SHA, resets: 3 };
    const r = sample({ tests: [{ name: "t", status: "fail", duration_ms: 1, message: "m".repeat(70000) }], outcome: "fail", before });
    const fitted = fitResult(r);
    const n = JSON.stringify({ ...r, log: "" }).length;
    expect(fitted.tests).toHaveLength(1);
    expect(fitted.tests[0]).toMatchObject({ name: "harness", status: "fail", message: `the result is ${n} characters, over the check run's 65,535` });
    expect(fitted).toMatchObject({ outcome: "fail", log: "", sha: SHA, run_id: 1, before });
    expect(schemaErrors(fitted)).toBeNull();
  });
});

describe("fitSummary (spec 258 AC-2)", () => {
  it("cuts at a line and names the cut lines", () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `test-${i}: pass (${"y".repeat(40)})`);
    const out = fitSummary(lines.join("\n"));
    expect(out.length).toBeLessThanOrEqual(OUTPUT_LIMIT);
    const parts = out.split("\n");
    const last = parts.pop()!;
    const k = lines.length - parts.length;
    expect(last).toBe(`… ${k} more tests`);
    expect(parts).toEqual(lines.slice(0, parts.length));
    expect(out.length + lines[parts.length]!.length + 1).toBeGreaterThan(OUTPUT_LIMIT - 5);
  });
  it("leaves a short summary alone", () => expect(fitSummary("a\nb")).toBe("a\nb"));
});

describe("completeCheck retries (spec 258 AC-1)", () => {
  function api(answers: Array<number | "throw">) {
    const sleeps: number[] = [];
    let n = 0;
    const a: CheckApi = {
      apiUrl: "https://x", repo: "o/r", token: "t",
      sleep: async (ms) => { sleeps.push(ms); },
      fetch: (async () => {
        n++;
        const next = answers.shift()!;
        if (next === "throw") throw new Error("reset");
        return new Response("body", { status: next });
      }) as unknown as typeof fetch,
    };
    return { a, sleeps, count: () => n };
  }
  it("a 502 then a 200 completes after one wait", async () => {
    const t = api([502, 200]);
    await completeCheck(t.a, 1, sample());
    expect(t.sleeps).toEqual([5000]);
    expect(t.count()).toBe(2);
  });
  it("four 503s throw after waits of 5, 15 and 45 s", async () => {
    const t = api([503, 503, 503, 503]);
    await expect(completeCheck(t.a, 1, sample())).rejects.toMatchObject({ status: 503, message: expect.stringContaining("503 body") });
    expect(t.sleeps).toEqual([5000, 15000, 45000]);
    expect(t.count()).toBe(4);
  });
  it("retries a thrown fetch and a 429", async () => {
    const t = api(["throw", 429, 200]);
    await completeCheck(t.a, 1, sample());
    expect(t.sleeps).toEqual([5000, 15000]);
  });
  it("a 422 throws after one request carrying the status", async () => {
    const t = api([422]);
    const e = await completeCheck(t.a, 1, sample()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CheckError);
    expect((e as CheckError).status).toBe(422);
    expect(t.count()).toBe(1);
    expect(t.sleeps).toEqual([]);
  });
});

describe("cutLog with the console marker (spec 262 AC-3)", () => {
  const marker = consoleMarker(SHA);
  const consoleLines = Array.from({ length: 1000 }, (_, i) => `console line ${i} é ${"x".repeat(60)}`);
  const text = ["chip query", "flasher output", marker, ...consoleLines, "the last line"].join("\n") + "\n";
  const res = (log: string): HilResult => ({ outcome: "pass", kind: "pr", sha: SHA, run_id: 1, board: emptyBoard("ok"), tests: [], log });
  it("returns a text within the limit unchanged", () => {
    const t = `setup\n${marker}\nline\n`;
    expect(cutLog(t)).toBe(t);
  });
  it("keeps the head, a cut line and the tail", () => {
    const out = cutLog(text);
    const lines = text.split("\n");
    expect(out.startsWith(`${marker}\nconsole line 0 `)).toBe(true);
    expect(out).not.toContain("flasher output");
    expect(out.split(CUT_LINE).length).toBe(2);
    expect(out.endsWith("the last line\n")).toBe(true);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(32768);
    const head = out.slice(0, out.indexOf(CUT_LINE));
    expect(Buffer.byteLength(head)).toBeLessThanOrEqual(Math.floor((32768 * 3) / 8));
    for (const l of out.split("\n")) if (l !== "" && l !== CUT_LINE) expect(lines).toContain(l);
    expect(schemaErrors(res(out))).toBeNull();
  });
  it("keeps the marker first when cut again at smaller limits", () => {
    const out = cutLog(text);
    for (const limit of [32768, 8192]) {
      const again = cutLog(out, limit);
      expect(again.startsWith(`${marker}\n`)).toBe(true);
      expect(Buffer.byteLength(again)).toBeLessThanOrEqual(limit);
    }
  });
  it("fitResult keeps the marker first", () => {
    const r = { ...res(cutLog(text)), tests: [{ name: "a", status: "fail" as const, duration_ms: 1, message: "m".repeat(40000) }] };
    const out = fitResult(r);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(OUTPUT_LIMIT);
    expect(out.log.startsWith(`${marker}\n`)).toBe(true);
  });
});

describe("a rig result (spec 276 AC-6, AC-7)", () => {
  const base = (): HilResult => ({
    outcome: "rig", kind: "pr", sha: SHA, run_id: 7,
    board: { status: "ok", firmware_sha: SHA, uptime_s: 3, resets: 0, free_heap: 1, free_psram: 2 },
    tests: [
      { name: "relay-traffic", status: "fail", duration_ms: 12, message: "link degraded: rx rose by 66", cause: "link" },
      { name: "relay-connect", status: "pass", duration_ms: 1 },
      { name: "wifi-join", status: "fail", duration_ms: 1, message: "no\nnet" },
    ],
    link: { samples: 40, bytes_sent: 1000, bytes_retrans: 90, rtt_ms_max: 812, host: "wifi", rssi: -61 },
    log: "x\n",
  });
  it("validates with cause, link and outcome rig", () => {
    expect(schemaErrors(base())).toBeNull();
    expect(schemaErrors({ ...base(), link: { ...base().link!, rtt_ms_max: null, rssi: null, host: "unknown" } })).toBeNull();
  });
  it("refuses an unknown cause and a link missing a field", () => {
    const r = base();
    expect(schemaErrors({ ...r, tests: [{ ...r.tests[0]!, cause: "rig" }] })).not.toBeNull();
    const { rssi: _rssi, ...rest } = r.link!;
    expect(schemaErrors({ ...r, link: rest })).not.toBeNull();
    expect(schemaErrors({ ...r, link: { ...r.link!, host: "wired2" } })).not.toBeNull();
  });
  it("marks the cause in the summary line, and only there", () => {
    expect(summaryOf(base()).split("\n")).toEqual([
      "relay-traffic: fail [link] (link degraded: rx rose by 66)", "relay-connect: pass", "wifi-join: fail (no net)",
    ]);
  });
  it("completes the check with conclusion failure and title hil: rig", async () => {
    let body: { conclusion: string; output: { title: string } } | undefined;
    const a: CheckApi = {
      apiUrl: "https://x", repo: "o/r", token: "t", sleep: async () => {},
      fetch: (async (_u: string, init: { body: string }) => {
        body = JSON.parse(init.body);
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    };
    await completeCheck(a, 1, base());
    expect(body).toMatchObject({ conclusion: "failure", output: { title: "hil: rig" } });
  });
});

describe("the link configuration (spec 276 AC-3)", () => {
  const withBoard = (edit: (c: any) => void) => {
    const dir = tmp();
    const config = JSON.parse(readFileSync(new URL("../board.json", import.meta.url), "utf8"));
    edit(config);
    const path = join(dir, "board.json");
    writeFileSync(path, JSON.stringify(config));
    return () => loadConfig(pathToFileURL(path));
  };
  it("has the first values", () => {
    const c = loadConfig();
    expect(c.expected.link).toEqual({ retrans_share: 0.02, rtt_ms: 500, settle_s: 3 });
    expect(c.timeouts_s.link).toBe(120);
    expect(c.timeouts_s.reader_attach).toBe(120);
  });
  it("holds the floors of the internal RAM (spec 444 AC-4)", () => {
    expect(loadConfig().expected.memory).toEqual({ station_min_internal: 8192, portal_min_internal: 8192 });
  });
  it.each([
    ["expected.memory.station_min_internal", (c: any) => { delete c.expected.memory; }],
    ["expected.memory.portal_min_internal", (c: any) => { delete c.expected.memory.portal_min_internal; }],
    ["expected.memory.station_min_internal", (c: any) => { c.expected.memory.station_min_internal = -1; }],
    ["expected.memory.portal_min_internal", (c: any) => { c.expected.memory.portal_min_internal = 8192.5; }],
  ])("refuses a bad %s", (field, edit) => {
    expect(withBoard(edit)).toThrow(field);
  });
  it.each([
    ["expected.link.retrans_share", (c: any) => { c.expected.link.retrans_share = 0; }],
    ["expected.link.retrans_share", (c: any) => { c.expected.link.retrans_share = 1; }],
    ["expected.link.retrans_share", (c: any) => { c.expected.link.retrans_share = "0.1"; }],
    ["expected.link.rtt_ms", (c: any) => { c.expected.link.rtt_ms = 0; }],
    ["expected.link.settle_s", (c: any) => { delete c.expected.link.settle_s; }],
    ["expected.link.retrans_share", (c: any) => { delete c.expected.link; }],
    ["timeouts_s.link", (c: any) => { c.timeouts_s.link = -1; }],
    ["timeouts_s.link", (c: any) => { delete c.timeouts_s.link; }],
    ["timeouts_s.reader_attach", (c: any) => { delete c.timeouts_s.reader_attach; }],
    ["timeouts_s.reader_attach", (c: any) => { c.timeouts_s.reader_attach = 0; }],
  ])("refuses a bad %s", (field, edit) => {
    expect(withBoard(edit)).toThrow(field);
  });
});

describe("the carried count (spec 255 AC-1 to AC-3)", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const ok = (over: Partial<Count> = {}): Loaded => ({ state: "ok", count: { sha: A, carried: 2, seen: 1, open: true, ...over } });
  const missing: Loaded = { state: "missing" };
  const invalid: Loaded = { state: "invalid" };

  it("reads a missing file, an invalid one and a count, and writes through a rename", () => {
    const cache = tmp();
    expect(readCount(cache)).toEqual(missing);
    writeCount(cache, { sha: A, carried: 0, seen: 0, open: true });
    expect(readCount(cache)).toEqual({ state: "ok", count: { sha: A, carried: 0, seen: 0, open: true } });
    expect(readdirSync(cache)).toEqual(["soak-count.json"]);
    for (const bad of ["not json", "[]", "null", JSON.stringify({ sha: A, carried: -2, seen: 0, open: true }), JSON.stringify({ sha: A, carried: 0, seen: -1, open: true }),
      JSON.stringify({ sha: A, carried: 0.5, seen: 0, open: true }), JSON.stringify({ sha: 3, carried: 0, seen: 0, open: true }), JSON.stringify({ sha: A, carried: 0, seen: 0 }),
      JSON.stringify({ sha: A, carried: 0, seen: 0, open: "yes" })]) {
      writeFileSync(countPath(cache), bad);
      expect(readCount(cache)).toEqual(invalid);
    }
    writeFileSync(countPath(cache), JSON.stringify({ sha: null, carried: -1, seen: 0, open: false }));
    expect(readCount(cache).state).toBe("ok");
  });

  it("reports carried plus the board's count for an open count of the line's commit, and moves seen", () => {
    expect(report(ok(), { sha: A, resets: 3 })).toEqual({ resets: 5, next: { sha: A, carried: 2, seen: 3, open: true } });
    expect(report(ok(), { sha: A, resets: 1 })).toEqual({ resets: 3, next: null });
  });

  it("reports -1 for a negative carried or board count, and when the board's count fell below seen", () => {
    expect(report(ok({ carried: -1 }), { sha: A, resets: 3 })).toEqual({ resets: -1, next: { sha: A, carried: -1, seen: 3, open: true } });
    // A negative board count cannot become `seen` (which must stay nonnegative), but it also cannot turn clean later.
    expect(report(ok(), { sha: A, resets: -1 })).toEqual({ resets: -1, next: { sha: A, carried: -1, seen: 1, open: true } });
    expect(report(ok({ carried: -1 }), { sha: A, resets: 1 })).toEqual({ resets: -1, next: null });
    expect(report(ok({ seen: 4 }), { sha: A, resets: 3 })).toEqual({ resets: -1, next: { sha: A, carried: -1, seen: 3, open: true } });
  });

  it("leaves the board's count alone when the count is missing, invalid, closed or of another commit", () => {
    for (const l of [missing, invalid, ok({ open: false }), ok({ sha: B })]) expect(report(l, { sha: A, resets: 4 })).toEqual({ resets: 4, next: null });
  });

  it("opens on a new last-good image whatever was there", () => {
    expect(openNew(B)).toEqual({ sha: B, carried: 0, seen: 0, open: true });
  });

  it("opens again on a flash-back of the same image, keeping carried", () => {
    expect(openBack(ok({ open: false, carried: 4, seen: 9 }), A)).toEqual({ sha: A, carried: 4, seen: 0, open: true });
  });

  it("opens afresh for another commit or a missing file, and with -1 for an invalid one", () => {
    expect(openBack(ok(), B)).toEqual({ sha: B, carried: 0, seen: 0, open: true });
    expect(openBack(missing, B)).toEqual({ sha: B, carried: 0, seen: 0, open: true });
    expect(openBack(invalid, B)).toEqual({ sha: B, carried: -1, seen: 0, open: true });
  });

  it("closes with the reported count of a matching line, and with -1 for no line or another commit's", () => {
    expect(closeBefore(ok(), { sha: A, resets: 3 })).toEqual({ sha: A, carried: 5, seen: 1, open: false });
    expect(closeBefore(ok(), null)).toEqual({ sha: A, carried: -1, seen: 1, open: false });
    expect(closeBefore(ok(), { sha: B, resets: 0 })).toEqual({ sha: A, carried: -1, seen: 1, open: false });
    expect(closeBefore(ok({ seen: 4 }), { sha: A, resets: 3 })?.carried).toBe(-1);
    expect(closeBefore(ok({ carried: -1 }), { sha: A, resets: 3 })?.carried).toBe(-1);
  });

  it("changes nothing when the count is not open, missing or invalid", () => {
    for (const l of [missing, invalid, ok({ open: false })]) {
      expect(closeBefore(l, { sha: A, resets: 3 })).toBeNull();
      expect(closeNetConfig(l, null)).toBeNull();
    }
  });

  it("net-config keeps the count open on a matching line, with seen 0", () => {
    expect(closeNetConfig(ok(), { sha: A, resets: 3 })).toEqual({ sha: A, carried: 5, seen: 0, open: true });
    expect(closeNetConfig(ok(), null)).toEqual({ sha: A, carried: -1, seen: 0, open: false });
    expect(closeNetConfig(ok(), { sha: B, resets: 1 })).toEqual({ sha: A, carried: -1, seen: 0, open: false });
  });
});

describe("cutLog keeps a panic's text (spec 438 AC-5)", () => {
  const marker = consoleMarker(SHA);
  const filler = (n: number, tag = "console") => Array.from({ length: n }, (_, i) => `${tag} line ${i} ${"x".repeat(60)}`);
  const build = (before: string[], middle: string[], after: string[]): string => [marker, ...before, ...middle, ...after].join("\n") + "\n";
  const evidence = [
    "***ERROR*** A stack overflow in task button has been detected.",
    "Backtrace: 0x4037c5cd:0x3fca74c0 0x4037c599:0x3fca74e0 0x4037cda2:0x3fca7500 |<-CORRUPTED",
    "Rebooting...",
  ];
  const count = (out: string, line: string): number => out.split("\n").filter((l) => l === line).length;

  it("keeps the three lines of a stack overflow from the dropped part, once each", () => {
    const text = build(filler(200, "a"), [...evidence, ...filler(100, "m")], filler(800, "z"));
    const out = cutLog(text);
    for (const l of evidence) expect(count(out, l)).toBe(1);
    expect(out.startsWith(`${marker}\n`)).toBe(true);
    expect(out.endsWith("z line 799 " + "x".repeat(60) + "\n")).toBe(true);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(32768);
    expect(out.split(CUT_LINE).length).toBe(3);
  });
  it("keeps a block with no Rebooting line to 40 lines", () => {
    const numbered = Array.from({ length: 99 }, (_, i) => `n${i} ${"y".repeat(50)}`);
    const text = build(filler(200, "a"), ["Guru Meditation Error: Core 0 panic'ed", ...numbered, ...filler(100, "m")], filler(800, "z"));
    const out = cutLog(text);
    expect(out).toContain("Guru Meditation Error:");
    expect(out).toContain(numbered[38]!);
    expect(out).not.toContain(numbered[39]!);
  });
  it("keeps at most an eighth of the limit, in whole lines", () => {
    const block = (k: number) => [`assert failed: task ${k}`, ...Array.from({ length: 38 }, (_, i) => `b${k}.${i} ${"w".repeat(50)}`), "Rebooting..."];
    const text = build(filler(200, "a"), [0, 1, 2].flatMap((k) => [...block(k), ...filler(5, "m")]), filler(800, "z"));
    const out = cutLog(text);
    const middle = out.slice(out.indexOf(CUT_LINE));
    const kept = middle.slice(0, middle.indexOf("z line"));
    const keptLines = kept.split("\n").filter((l) => /^(assert failed|b\d\.\d+ |Rebooting)/.test(l));
    expect(keptLines.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(keptLines.map((l) => l + "\n").join(""))).toBeLessThanOrEqual(4096);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(32768);
    for (const l of keptLines) expect(count(out, l)).toBe(1);
  });
  it("leaves the result as spec 262 gives it for a panic only in the head or the tail, or none", () => {
    const plain = cutLog(build(filler(200, "a"), filler(100, "m"), filler(800, "z")));
    expect(plain.split(CUT_LINE).length).toBe(2);
    const inHead = cutLog(build([...evidence, ...filler(199, "a")], filler(100, "m"), filler(800, "z")));
    expect(inHead.split(CUT_LINE).length).toBe(2);
    const inTail = cutLog(build(filler(200, "a"), filler(100, "m"), [...filler(800, "z"), ...evidence]));
    expect(inTail.split(CUT_LINE).length).toBe(2);
    expect(inTail.endsWith("Rebooting...\n")).toBe(true);
  });

  describe("a start line inside a block begun earlier starts no new block", () => {
    const A = "Guru Meditation Error: Core 0 panic'ed (LoadProhibited)";
    const lastLine = "z line 799 " + "x".repeat(60) + "\n";
    const quiet = (b: string) => "q".repeat(b.length);
    for (const B of ["abort() was called at PC 0x4037c5cd on core 0", "Guru Meditation Error: Core 1 panic'ed (StoreProhibited)"]) {
      it(`leaves the result unchanged for ${B.slice(0, 12)} in the dropped part of a block begun in the head`, () => {
        const mk = (second: string) => build([...filler(160, "a"), A, ...filler(20, "b")], [second, ...filler(100, "m")], filler(800, "z"));
        const out = cutLog(mk(B));
        expect(out.indexOf(A)).toBeGreaterThanOrEqual(0);
        expect(out.indexOf(A)).toBeLessThan(out.indexOf(CUT_LINE));
        expect(out).not.toContain(B);
        expect(out.split(CUT_LINE).length).toBe(2);
        expect(out.endsWith(lastLine)).toBe(true);
        expect(out).toBe(cutLog(mk(quiet(B))));
      });
    }

    it("holds for a block that starts before the console marker and runs past it", () => {
      const B = "abort() was called at PC 0x4037c5cd on core 0";
      const text = ["setup line\n", `${A}\n`, `${marker}\n`, ...filler(10, "a").map((l) => l + "\n"), `${B}\n`, ...filler(100, "z").map((l) => l + "\n")].join("");
      const out = cutLog(text, 1024);
      expect(out.startsWith(`${marker}\n`)).toBe(true);
      expect(out).not.toContain(B);
      expect(out.split(CUT_LINE).length).toBe(2);
      expect(Buffer.byteLength(out)).toBeLessThanOrEqual(1024);
    });

    it("keeps a later block once when 40 lines have passed since the head's start line", () => {
      const B = "abort() was called at PC 0x4037c5cd on core 0";
      const out = cutLog(build([...filler(160, "a"), A], [...filler(45, "b"), B, ...filler(100, "m")], filler(800, "z")));
      expect(count(out, B)).toBe(1);
      expect(out.split(CUT_LINE).length).toBe(3);
    });

    it("keeps a later block once when the head's block ended at its Rebooting line", () => {
      const B = "abort() was called at PC 0x4037c5cd on core 0";
      const out = cutLog(build([...filler(160, "a"), A, "Rebooting...", ...filler(8, "b")], [...filler(10, "c"), B, ...filler(100, "m")], filler(800, "z")));
      expect(out.indexOf(A)).toBeLessThan(out.indexOf(CUT_LINE));
      expect(count(out, B)).toBe(1);
      expect(out.split(CUT_LINE).length).toBe(3);
    });
  });
});

describe("the host note (spec 494)", () => {
  it("says that nothing was printed", () => {
    expect(hostNote("flash", 300, "")).toBe("host step slow: docker flash did not finish within 300 s and was stopped; its container printed nothing");
  });
  it("counts whitespace as nothing", () => {
    expect(hostNote("reader", 120, " \n\t ")).toBe("host step slow: docker reader did not finish within 120 s and was stopped; its container printed nothing");
  });
  it("says that output had been printed", () => {
    expect(hostNote("nvs-image", 60, "Creating network\n")).toBe("host step slow: docker nvs-image did not finish within 60 s and was stopped; its container had printed output");
  });
  it("rounds a limit that is not whole up", () => {
    expect(hostNote("postgres", 59.2, "")).toContain("within 60 s and");
  });
});
