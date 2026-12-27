import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { ATTACH_LINE, dockerSerial, chipQueryArgs, dockerFlasher, dockerHardware, dockerNvs, eraseStorageArgs, flashArgs, imageName, readerArgs, type Exec } from "../src/docker.ts";
import { makeBuild } from "./fakes.ts";
import { storagePartition } from "../src/partition-table.ts";
import { readFlasherArgs } from "../src/flasher-args.ts";

const IMAGE = "example/image:1@sha256:" + "0".repeat(64);

/** A partition table with nvs, phy_init, factory and storage, as firmware/partitions.csv lays them out. */
export function tableWithStorage(): Buffer {
  const entry = (type: number, subtype: number, offset: number, size: number, label: string): Buffer => {
    const b = Buffer.alloc(32, 0);
    b.writeUInt16LE(0x50aa, 0);
    b[2] = type;
    b[3] = subtype;
    b.writeUInt32LE(offset, 4);
    b.writeUInt32LE(size, 8);
    b.write(label, 12, "utf8");
    return b;
  };
  return Buffer.concat([
    entry(1, 2, 0x9000, 0x6000, "nvs"),
    entry(1, 1, 0xf000, 0x1000, "phy_init"),
    entry(0, 0, 0x10000, 0x300000, "factory"),
    entry(1, 0x83, 0xc00000, 0x400000, "storage"),
    Buffer.alloc(32, 0xff),
  ]);
}

describe("the storage partition is erased wherever an image is flashed (spec 224 AC-18)", () => {
  it("finds storage in the table as nvs is found, and erases it before writing", () => {
    expect(storagePartition(tableWithStorage())).toMatchObject({ offset: 0xc00000, size: 0x400000 });
    const dir = makeBuild();
    writeFileSync(join(dir, "partition_table/partition-table.bin"), tableWithStorage());
    const a = eraseStorageArgs(IMAGE, "/dev/ttyUSB0", dir, readFlasherArgs(dir));
    expect(a.slice(-3)).toEqual(["erase_region", "0xc00000", "0x400000"]);
    expect(a).not.toContain("write_flash");
    expect(flashArgs(IMAGE, "/dev/ttyUSB0", dir, readFlasherArgs(dir))).not.toContain("erase_region");
  });
  it("flashes a table without storage as before", () => {
    const dir = makeBuild();
    expect(storagePartition(Buffer.from(readFileSync(join(dir, "partition_table/partition-table.bin"))))).toBeNull();
    expect(eraseStorageArgs(IMAGE, "/dev/ttyUSB0", dir, readFlasherArgs(dir))).toEqual([]);
  });
  it("restore and the flash back go through the same flasher call, so they erase too", () => {
    const dir = makeBuild();
    writeFileSync(join(dir, "partition_table/partition-table.bin"), tableWithStorage());
    const seen: string[][] = [];
    const exec: Exec = async (args) => {
      seen.push(args);
      return { code: 0, output: "" };
    };
    return dockerFlasher(IMAGE, T, exec, (p) => p).flash("/dev/ttyUSB0", dir).then(() => {
      expect(seen[0]).toContain("erase_region");
      expect(seen[1]).toContain("write_flash");
    });
  });
});

const T = { download_mode: 60, flash: 300 };

describe("the docker commands (AC-17)", () => {
  it("queries the chip with esptool in the image, on the resolved device", () => {
    const a = chipQueryArgs(IMAGE, "/dev/ttyUSB0");
    expect(a.slice(0, 5)).toEqual(["run", "--rm", "--device", "/dev/ttyUSB0", IMAGE]);
    expect(a).toContain("chip_id");
    expect(a).toContain("no_reset");
  });
  it("flashes the offsets and files of flasher_args.json, in offset order, with its flash settings", () => {
    const dir = makeBuild();
    const a = flashArgs(IMAGE, "/dev/ttyUSB0", dir, readFlasherArgs(dir));
    expect(a).toContain(`${dir}:/img:ro`);
    const i = a.indexOf("write_flash");
    expect(a.slice(i)).toEqual(["write_flash", "--flash_mode", "dio", "--flash_size", "16MB", "--flash_freq", "80m", "0x0", "bootloader/bootloader.bin", "0x8000", "partition_table/partition-table.bin", "0x10000", "panelator.bin"]);
    expect(a[a.indexOf("--chip") + 1]).toBe("esp32s3");
    expect(a[a.indexOf("--after") + 1]).toBe("no_reset");
  });
  it("starts the reader passive (no reset) or with a reset", () => {
    const passive = readerArgs(IMAGE, "/dev/ttyUSB0", "n", { reset: false }, 30);
    const reset = readerArgs(IMAGE, "/dev/ttyUSB0", "n", { reset: true }, 30);
    expect(passive.slice(-4)).toEqual(["/reader.py", "/dev/ttyUSB0", "passive", "30"]);
    expect(reset.slice(-2)[0]).toBe("reset");
    expect(passive.join(" ")).toContain("reader.py:/reader.py:ro");
  });
  it("maps exit codes and output to the flasher interface, resolving the by-id link first", async () => {
    const seen: string[][] = [];
    const exec: Exec = async (args) => {
      seen.push(args);
      return args.includes("chip_id") ? { code: 2, output: "no answer" } : { code: 0, output: "Hash of data verified." };
    };
    const f = dockerFlasher(IMAGE, T, exec, () => "/dev/ttyUSB0");
    expect(await f.chipQuery("/dev/serial/by-id/x")).toEqual({ ok: false, output: "no answer" });
    expect(await f.flash("/dev/serial/by-id/x", makeBuild())).toEqual({ ok: true, output: "Hash of data verified." });
    expect(seen.every((a) => a[3] === "/dev/ttyUSB0")).toBe(true);
    const killed = dockerFlasher(IMAGE, T, async () => ({ code: null, output: "killed" }), () => "/dev/ttyUSB0");
    expect((await killed.chipQuery("p")).ok).toBe(false);
  });
  it("names the image only from firmware/idf-image.txt", () => {
    const file = join(mkdtempSync(join(tmpdir(), "img-")), "idf-image.txt");
    writeFileSync(file, `${IMAGE}\n`);
    expect(imageName(file)).toBe(IMAGE);
    expect(imageName()).toMatch(/^[^\s@]+@sha256:[0-9a-f]{64}$/);
  });
});

describe("the flasher's timeouts come from board.json (spec 259)", () => {
  const timeouts = { download_mode: 7, flash: 11, reader_attach: 120 };
  const recorder = () => {
    const ms: Array<number | undefined> = [];
    const exec: Exec = async (_a, t) => {
      ms.push(t);
      return { code: 0, output: "" };
    };
    return { ms, exec };
  };
  it("bounds the chip query by download_mode", async () => {
    const { ms, exec } = recorder();
    await dockerFlasher(IMAGE, timeouts, exec, (p) => p).chipQuery("/dev/x");
    expect(ms).toEqual([7000]);
  });
  it("bounds the erase and the flash by flash", async () => {
    const { ms, exec } = recorder();
    const dir = makeBuild();
    writeFileSync(join(dir, "partition_table/partition-table.bin"), tableWithStorage());
    await dockerFlasher(IMAGE, timeouts, exec, (p) => p).flash("/dev/x", dir);
    expect(ms).toEqual([11000, 11000]);
  });
  it("bounds a flash without storage by flash, once", async () => {
    const { ms, exec } = recorder();
    await dockerFlasher(IMAGE, timeouts, exec, (p) => p).flash("/dev/x", makeBuild());
    expect(ms).toEqual([11000]);
  });
  it("bounds writeImage by flash", async () => {
    const { ms, exec } = recorder();
    await dockerFlasher(IMAGE, timeouts, exec, (p) => p).writeImage("/dev/x", { offset: 0x10000, file: "/tmp/x.bin" });
    expect(ms).toEqual([11000]);
  });
  it("dockerHardware passes the timeouts to its flasher", async () => {
    const { ms, exec } = recorder();
    await dockerHardware({}, timeouts, exec).flasher.chipQuery("/dev/null");
    expect(ms).toEqual([7000]);
  });
});

describe("a command the harness stopped carries the host note (spec 494 AC-6)", () => {
  const timeouts = { download_mode: 7, flash: 11, reader_attach: 120 };
  const note = (step: string, n: number, what: string): string => `host step slow: docker ${step} did not finish within ${n} s and was stopped; its container ${what}`;
  const stopped = (output = ""): Exec => async () => ({ code: null, output, stopped: true });
  const failed: Exec = async () => ({ code: 2, output: "boom" });
  it("notes a chip query", async () => {
    expect(await dockerFlasher(IMAGE, timeouts, stopped(), (p) => p).chipQuery("/dev/x")).toEqual({ ok: false, output: "", note: note("chip-query", 7, "printed nothing") });
  });
  it("notes a write image", async () => {
    expect(await dockerFlasher(IMAGE, timeouts, stopped("x"), (p) => p).writeImage("/dev/x", { offset: 0, file: "/tmp/x.bin" })).toEqual({ ok: false, output: "x", note: note("write-image", 11, "had printed output") });
  });
  it("notes a stopped erase and a stopped flash", async () => {
    const dir = makeBuild();
    writeFileSync(join(dir, "partition_table/partition-table.bin"), tableWithStorage());
    expect((await dockerFlasher(IMAGE, timeouts, stopped(), (p) => p).flash("/dev/x", dir)).note).toBe(note("erase-storage", 11, "printed nothing"));
    let n = 0;
    const second: Exec = async () => (++n === 1 ? { code: 0, output: "" } : { code: null, output: "", stopped: true });
    expect((await dockerFlasher(IMAGE, timeouts, second, (p) => p).flash("/dev/x", dir)).note).toBe(note("flash", 11, "printed nothing"));
  });
  it("gives no note for a command that failed on its own", async () => {
    const f = dockerFlasher(IMAGE, timeouts, failed, (p) => p);
    expect(await f.chipQuery("/dev/x")).toEqual({ ok: false, output: "boom" });
    expect(await f.flash("/dev/x", makeBuild())).toEqual({ ok: false, output: "boom" });
    expect(await f.writeImage("/dev/x", { offset: 0, file: "/tmp/x.bin" })).toEqual({ ok: false, output: "boom" });
  });
  it("notes the generator by its last call only", async () => {
    expect(await dockerNvs(IMAGE, stopped(), "1:1").generate("/d", "a", "b", 16)).toEqual({ ok: false, output: "", note: note("nvs-image", 60, "printed nothing") });
    let n = 0;
    const firstStopped: Exec = async () => (++n === 1 ? { code: null, output: "", stopped: true } : { code: 1, output: "bad csv" });
    expect(await dockerNvs(IMAGE, firstStopped, "1:1").generate("/d", "a", "b", 16)).toEqual({ ok: false, output: "bad csv" });
    expect(await dockerNvs(IMAGE, failed, "1:1").generate("/d", "a", "b", 16)).toEqual({ ok: false, output: "boom" });
  });
});

describe("the reader's attach line (spec 494 AC-1 to AC-4)", () => {
  it("prints the attach line once, after the port is opened and before the reset pulse", () => {
    const src = readFileSync(new URL("../src/reader.py", import.meta.url), "utf8");
    const lines = src.split("\n");
    const at = lines.flatMap((l, i) => (l.includes(ATTACH_LINE) ? [i] : []));
    expect(at).toHaveLength(1);
    const open = lines.findIndex((l) => l.startsWith("ser.open()"));
    const pulse = lines.findIndex((l) => l.startsWith('if mode == "reset":'));
    expect(open).toBeGreaterThanOrEqual(0);
    expect(at[0]).toBeGreaterThan(open);
    expect(at[0]).toBeLessThan(pulse);
    expect(lines[at[0]]).toContain("flush=True");
  });

  it("settles after the pulse and prints the driver's lines before reading commands (spec 528 AC-4)", () => {
    const src = readFileSync(new URL("../src/reader.py", import.meta.url), "utf8");
    const lines = src.split("\n");
    const idx = (pred: (l: string) => boolean, from = 0): number => {
      const i = lines.findIndex((l, k) => k >= from && pred(l));
      expect(i).toBeGreaterThanOrEqual(from);
      return i;
    };
    const open = idx((l) => l.startsWith("ser.open()"));
    const attach = idx((l) => l.includes(ATTACH_LINE), open);
    const mode = idx((l) => l.startsWith('if mode == "reset":'), attach);
    const release = idx((l) => l.trim() === "ser.rts = False", mode);
    const settle = idx((l) => /time\.sleep\(/.test(l), release);
    expect(Number(/time\.sleep\(([\d.]+)\)/.exec(lines[settle]!)![1])).toBeGreaterThanOrEqual(0.2);
    const modem = idx((l) => l.includes("TIOCMGET"), settle);
    const pulse = idx((l) => l.includes("reset pulsed; the driver reports dtr="), modem);
    expect(lines[pulse]).toContain("flush=True");
    expect(lines.slice(modem, pulse).join("\n")).toContain('dtr = rts = "?"');
    idx((l) => l.includes("threading.Thread(target=control"), pulse);
  });

  const rig = (attachSeconds = 120) => {
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = { write: () => true };
    child.kill = () => {};
    let fire: (() => void) | undefined;
    let ms = 0;
    const removed: string[] = [];
    const serial = dockerSerial(IMAGE, (p) => p, 600, attachSeconds, {
      spawn: () => child,
      setTimer: (fn, t) => {
        fire = fn;
        ms = t;
        return 1;
      },
      clearTimer: () => {},
      removeContainer: (n) => void removed.push(n),
    });
    const tick = () => new Promise<void>((r) => setTimeout(r, 5));
    return { child, serial, removed, fire: () => fire?.(), ms: () => ms, tick };
  };
  const ENTRY = ["Activating ESP-IDF 5.5", "Done! You can now compile ESP-IDF projects."];
  const state = (p: Promise<unknown>) => {
    const s = { done: false as boolean, value: undefined as unknown, error: undefined as unknown };
    p.then((v) => ((s.done = true), (s.value = v)), (e) => ((s.done = true), (s.error = e)));
    return s;
  };

  it("stays pending through the entrypoint's lines, resolves on the attach line and returns the board's lines", async () => {
    const r = rig();
    const opened = state(r.serial.open("/dev/x", { reset: true }));
    expect(r.ms()).toBe(120_000);
    r.child.stdout.write(ENTRY.join("\n") + "\n");
    r.child.stderr.write("some docker noise\n");
    await r.tick();
    expect(opened.done).toBe(false);
    r.child.stdout.write(`${ATTACH_LINE}\nbanner line\n`);
    await r.tick();
    expect(opened.done).toBe(true);
    const session = opened.value as any;
    expect(await session.nextLine(1000)).toBe("banner line");
    r.child.stderr.write("oops\n");
    await r.tick();
    expect(await session.nextLine(1000)).toBe("reader: oops");
  });

  it("rejects with the host note of the reader when the limit passes, in both forms", async () => {
    const a = rig();
    const pa = state(a.serial.open("/dev/x", { reset: false }));
    a.fire();
    await a.tick();
    expect((pa.error as Error).message).toBe("host step slow: docker reader did not finish within 120 s and was stopped; its container printed nothing");
    expect(a.removed).toHaveLength(1);
    const b = rig();
    const pb = state(b.serial.open("/dev/x", { reset: false }));
    b.child.stdout.write("Activating ESP-IDF 5.5\n");
    await b.tick();
    b.fire();
    await b.tick();
    expect((pb.error as Error).message).toBe("host step slow: docker reader did not finish within 120 s and was stopped; its container had printed output");
    expect(b.removed).toHaveLength(1);
  });

  it("rejects with the last five printed lines when the command ends first", async () => {
    const r = rig();
    const p = state(r.serial.open("/dev/x", { reset: true }));
    r.child.stdout.write(["1", "2", "3", "4", "5", "6", "7"].join("\n") + "\n");
    await r.tick();
    r.child.emit("close", 1);
    await r.tick();
    expect((p.error as Error).message).toBe("the serial reader ended before it attached: 3 | 4 | 5 | 6 | 7");
    expect(r.removed).toHaveLength(1);
    const q = rig();
    const pq = state(q.serial.open("/dev/x", { reset: true }));
    q.child.emit("close", 1);
    await q.tick();
    expect((pq.error as Error).message).toBe("the serial reader ended before it attached");
  });
});
