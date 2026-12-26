// The real flasher and serial source (spec 106 AC-17): esptool and a pyserial reader run from the pinned image
// with `docker run --rm --device <port>`. The harness opens no device node itself.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { holdBoot } from "./boot-hold.ts";
import { hostNote, type HostStep } from "./host-note.ts";
import { readFlasherArgs, type FlasherArgs } from "./flasher-args.ts";
import { storagePartition } from "./partition-table.ts";
import type { BoardConfig } from "./config.ts";
import type { ExtraImage, Flasher, ToolResult } from "./flasher.ts";
import type { NvsGenerator } from "./net-config.ts";
import type { Serial, SerialOptions, SerialSession } from "./serial.ts";

const root = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
const READER = resolve(dirname(new URL(import.meta.url).pathname), "reader.py");

/** The image of firmware/idf-image.txt, the one place it is named. */
export function imageName(file = join(root, "firmware", "idf-image.txt")): string {
  return readFileSync(file, "utf8").trim();
}

const BAUD = "460800";

export function chipQueryArgs(image: string, device: string): string[] {
  return ["run", "--rm", "--device", device, image, "esptool.py", "--port", device, "--before", "default_reset", "--after", "no_reset", "chip_id"];
}

const extraMount = (extra: ExtraImage): string[] => ["-v", `${resolve(dirname(extra.file))}:/extra:ro`];
const extraFile = (extra: ExtraImage): string[] => [`0x${extra.offset.toString(16)}`, `/extra/${basename(extra.file)}`];

export function writeImageArgs(image: string, device: string, extra: ExtraImage): string[] {
  return [
    "run", "--rm", "--device", device, ...extraMount(extra), image,
    "esptool.py", "--chip", "esp32s3", "--port", device, "--baud", BAUD, "--before", "default_reset", "--after", "hard_reset",
    "write_flash", ...extraFile(extra),
  ];
}

/** The NVS partition generator of the pinned image, as the calling user, with no network and no device. */
export function nvsArgs(image: string, dir: string, csv: string, bin: string, size: number, user: string): string[] {
  return [
    "run", "--rm", "--network", "none", "--user", user, "-e", "HOME=/tmp", "-v", `${resolve(dir)}:/nvs`, "-w", "/nvs", image,
    "python3", "-m", "esp_idf_nvs_partition_gen", "generate", csv, bin, `0x${size.toString(16)}`,
  ];
}

export function dockerNvs(image: string, exec: Exec = dockerExec, user = `${process.getuid!()}:${process.getgid!()}`): NvsGenerator {
  return {
    async generate(dir, csv, bin, size) {
      // Once more on a failure: a container that starts while the laptop builds or flashes can time out or fail to start,
      // and the same call succeeds a moment later; a CSV the generator rejects fails both times.
      let r = await exec(nvsArgs(image, dir, csv, bin, size, user), 60_000);
      if (r.code !== 0) r = await exec(nvsArgs(image, dir, csv, bin, size, user), 60_000);
      return { ok: r.code === 0, output: r.output, ...noteOf(r, "nvs-image", 60) };
    },
  };
}

/**
 * The esptool command that erases the build's `storage` partition, found in its partition table as `nvs` is (spec 224
 * AC-18): so every run starts with no stored screen. Empty for a table without `storage` (an image from before it).
 */
export function eraseStorageArgs(image: string, device: string, dir: string, args: FlasherArgs): string[] {
  const table = Object.values(args.flash_files).find((f) => f.endsWith("partition-table.bin"));
  if (!table) return [];
  const storage = storagePartition(readFileSync(join(dir, table)));
  if (!storage) return [];
  // A command of its own: esptool's erase_region takes no chained command after it.
  return [
    "run", "--rm", "--device", device, image,
    "esptool.py", "--chip", args.extra_esptool_args?.chip ?? "esp32s3", "--port", device, "--baud", BAUD,
    "--before", "default_reset", "--after", "no_reset",
    "erase_region", `0x${storage.offset.toString(16)}`, `0x${storage.size.toString(16)}`,
  ];
}

export function flashArgs(image: string, device: string, dir: string, args: FlasherArgs, extra?: ExtraImage): string[] {
  const s = args.flash_settings;
  const files = Object.entries(args.flash_files).sort((a, b) => Number(a[0]) - Number(b[0]));
  return [
    "run", "--rm", "--device", device, "-v", `${resolve(dir)}:/img:ro`, ...(extra ? extraMount(extra) : []), "-w", "/img", image,
    "esptool.py", "--chip", args.extra_esptool_args?.chip ?? "esp32s3", "--port", device, "--baud", BAUD,
    "--before", "default_reset", "--after", "no_reset",
    "write_flash", "--flash_mode", s.flash_mode, "--flash_size", s.flash_size, "--flash_freq", s.flash_freq,
    ...files.flatMap(([offset, file]) => [offset, file]),
    ...(extra ? extraFile(extra) : []),
  ];
}

export function readerArgs(image: string, device: string, name: string, options: SerialOptions, maxSeconds: number): string[] {
  return [
    "run", "--rm", "-i", "--name", name, "--device", device, "-v", `${READER}:/reader.py:ro`, image,
    "python3", "/reader.py", device, options.reset ? "reset" : "passive", String(maxSeconds),
  ];
}

/** `stopped` is set when the harness killed the command at its limit (spec 494). */
export type Exec = (args: string[], timeoutMs: number) => Promise<{ code: number | null; output: string; stopped?: boolean }>;

/** The host note of a command the harness stopped, as a spreadable member; nothing for a command that ended on its own. */
function noteOf(r: { output: string; stopped?: boolean }, step: HostStep, limitSeconds: number): { note?: string } {
  return r.stopped ? { note: hostNote(step, limitSeconds, r.output) } : {};
}

export const dockerExec: Exec = (args, timeoutMs) =>
  new Promise((done) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d: Buffer) => (output += d.toString()));
    child.stderr.on("data", (d: Buffer) => (output += d.toString()));
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      done(stopped ? { code, output, stopped } : { code, output });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      done({ code: null, output: `${output}\n${e.message}` });
    });
  });

/** The device node behind a /dev/serial/by-id symlink, which is what `--device` needs. */
const deviceOf = (port: string): string => realpathSync(port);

/** The two bounds of `board.json` the flasher uses, in seconds. */
export type FlasherTimeouts = Pick<BoardConfig["timeouts_s"], "download_mode" | "flash">;

export function dockerFlasher(image: string, timeouts: FlasherTimeouts, exec: Exec = dockerExec, resolveDevice: (p: string) => string = deviceOf): Flasher {
  return {
    async chipQuery(port) {
      const r = await exec(chipQueryArgs(image, resolveDevice(port)), timeouts.download_mode * 1000);
      return { ok: r.code === 0, output: r.output, ...noteOf(r, "chip-query", timeouts.download_mode) } satisfies ToolResult;
    },
    async writeImage(port, extra) {
      const r = await exec(writeImageArgs(image, resolveDevice(port), extra), timeouts.flash * 1000);
      return { ok: r.code === 0, output: r.output, ...noteOf(r, "write-image", timeouts.flash) } satisfies ToolResult;
    },
    async flash(port, dir, extra) {
      const device = resolveDevice(port);
      const flasherArgs = readFlasherArgs(dir);
      const erase = eraseStorageArgs(image, device, dir, flasherArgs);
      if (erase.length > 0) {
        const e = await exec(erase, timeouts.flash * 1000);
        if (e.code !== 0) return { ok: false, output: e.output, ...noteOf(e, "erase-storage", timeouts.flash) } satisfies ToolResult;
      }
      const r = await exec(flashArgs(image, device, dir, flasherArgs, extra), timeouts.flash * 1000);
      return { ok: r.code === 0, output: r.output, ...noteOf(r, "flash", timeouts.flash) } satisfies ToolResult;
    },
  };
}

/** The line reader.py prints, flushed, once it has opened the port and before it resets the board (spec 494 AC-1). */
export const ATTACH_LINE = "--- hil: reader attached ---";

/** What `dockerSerial` takes from outside; the real spawn, timer and container removal are the defaults. */
export interface SerialIo {
  spawn?: (args: string[]) => ChildProcessWithoutNullStreams;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  removeContainer?: (name: string) => void;
}

export function dockerSerial(
  image: string,
  resolveDevice: (p: string) => string = deviceOf,
  maxSeconds = 600,
  attachSeconds = 120,
  io: SerialIo = {},
): Serial {
  const spawnDocker = io.spawn ?? ((args: string[]) => spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] }));
  const setTimer = io.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = io.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  const removeContainer = io.removeContainer ?? ((name: string) => void spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" }));
  return {
    async open(port, options): Promise<SerialSession> {
      const name = `panelator-hil-reader-${process.pid}-${Date.now()}`;
      const queue: string[] = [];
      // What the docker command printed before the attach line, on both streams: for the errors only, never the console.
      const printed: string[] = [];
      let printedText = "";
      let attached = false;
      let ended = false;
      let wake: (() => void) | undefined;
      const poke = (): void => wake?.();
      let child: ChildProcessWithoutNullStreams;
      const attachedSignal = new Promise<void>((resolveAttach, rejectAttach) => {
        let timer: unknown;
        let settled = false;
        const fail = (e: Error, stop: boolean): void => {
          if (settled) return;
          settled = true;
          clearTimer(timer);
          if (stop) child?.kill("SIGKILL");
          removeContainer(name);
          rejectAttach(e);
        };
        const ranOut = (): void => {
          if (attached) return;
          const last = printed.slice(-5);
          fail(new Error(`the serial reader ended before it attached${last.length > 0 ? `: ${last.join(" | ")}` : ""}`), false);
        };
        try {
          child = spawnDocker(readerArgs(image, resolveDevice(port), name, options, maxSeconds));
        } catch (e) {
          printed.push(e instanceof Error ? e.message : String(e));
          ranOut();
          return;
        }
        timer = setTimer(() => {
          if (attached || ended) return;
          fail(new Error(hostNote("reader", attachSeconds, printedText)), true);
        }, attachSeconds * 1000);
        createInterface({ input: child.stdout }).on("line", (l) => {
          if (!attached) {
            if (l === ATTACH_LINE) {
              attached = true;
              settled = true;
              clearTimer(timer);
              resolveAttach();
              return;
            }
            printedText += `${l}\n`;
            printed.push(l);
            return;
          }
          queue.push(l);
          poke();
        });
        child.stderr.on("data", (d: Buffer) => {
          const text = d.toString();
          if (!attached) {
            printedText += text;
            printed.push(...text.split("\n").map((x) => x.trim()).filter((x) => x !== ""));
            return;
          }
          queue.push(`reader: ${text.trim()}`);
          poke();
        });
        child.on("close", () => {
          ended = true;
          ranOut();
          poke();
        });
        child.on("error", (e) => {
          ended = true;
          printed.push(e.message);
          ranOut();
          poke();
        });
      });
      await attachedSignal;
      return {
        async nextLine(timeoutMs) {
          const deadline = Date.now() + timeoutMs;
          while (queue.length === 0) {
            const left = deadline - Date.now();
            if (ended || left <= 0) return null;
            await new Promise<void>((r) => {
              const t = setTimeout(r, left);
              wake = () => {
                clearTimeout(t);
                r();
              };
            });
          }
          return queue.shift() ?? null;
        },
        async holdBoot(ms) {
          await holdBoot((command) => child.stdin.write(command), (t) => new Promise<void>((r) => setTimeout(r, t)), ms);
        },
        async write(line) {
          if (/[\r\n]/.test(line)) throw new Error("a line written to the board holds no line break");
          child.stdin.write(`write ${line}\n`);
        },
        async close() {
          child.kill("SIGKILL");
          removeContainer(name);
        },
      };
    },
  };
}

export function dockerHardware(_env: Record<string, string | undefined>, timeouts: FlasherTimeouts & Partial<Pick<BoardConfig["timeouts_s"], "reader_attach">>, exec: Exec = dockerExec): { flasher: Flasher; serial: Serial; nvs: NvsGenerator } {
  const image = imageName();
  return { flasher: dockerFlasher(image, timeouts, exec), serial: dockerSerial(image, deviceOf, 600, timeouts.reader_attach), nvs: dockerNvs(image) };
}
