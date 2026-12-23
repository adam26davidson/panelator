import { canonicalConfig } from "./config.ts";
import { deepPlacement, TOO_DEEP } from "./config-depth.ts";
import { SimulatorError } from "./errors.ts";
import { parseFont, parseHexFont } from "./font.ts";
import { type LoadedModule, loadModule } from "./module.ts";
import {
  configOf,
  createScene,
  type Environment,
  type LogLine,
  MAX_ASSET_BYTES,
  MAX_ASSET_SIDE,
  MAX_LAYER_SIDE,
  MAX_PANEL_SIDE,
} from "./scene.ts";
import { createStore } from "./store.ts";

export interface ConformanceScene {
  abi: string;
  panel: { width: number; height: number };
  startUnixMs: number;
  utcOffsetS: number;
  ticks: number[];
  assets: { name: string; file: string; width: number; height: number; frames: number }[];
  placements: {
    module: string;
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
    opacity: number;
    config: Record<string, unknown>;
    seed: number;
    /** The `store` of the scene file: what the placement starts with (a scene of ABI 0.3). */
    initialStore?: Record<string, string>;
  }[];
}

export interface ConformanceFiles {
  /** The bytes of each module by name (`spike-clock`). */
  modules: Record<string, Uint8Array>;
  /** The bytes of each asset by its file (`spike-image.rgb`). */
  assets: Record<string, Uint8Array>;
  /** The font files as text: the two BDF files, Unifont (BDF) and Unscii-8 (hex) when the scene needs them. */
  fonts: { 1: string; 2: string; 3?: string; 4?: string };
}

type Obj = Record<string, unknown>;

function object(v: unknown, path: string, fields: readonly string[]): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new SimulatorError(`scene: ${path} is not an object`, { rule: "scene field" });
  const o = v as Obj;
  for (const k of Object.keys(o))
    if (!fields.includes(k))
      throw new SimulatorError(`scene: unknown field ${path === "" ? k : `${path}.${k}`}`, { rule: "scene field" });
  for (const k of fields)
    if (!(k in o))
      throw new SimulatorError(`scene: missing field ${path === "" ? k : `${path}.${k}`}`, { rule: "scene field" });
  return o;
}

function int(v: unknown, path: string, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max)
    throw new SimulatorError(`scene: ${path} is not an integer from ${min} to ${max}`, { rule: "scene field" });
  return v;
}

function text(v: unknown, path: string): string {
  if (typeof v !== "string") throw new SimulatorError(`scene: ${path} is not a string`, { rule: "scene field" });
  return v;
}

function list(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new SimulatorError(`scene: ${path} is not a list`, { rule: "scene field" });
  return v;
}

/** Reads a scene file of the document's "The conformance profile"; an unknown or missing field is an error naming it. */
export function readScene(json: unknown): ConformanceScene {
  if (typeof json === "string") {
    const deep = deepPlacement(json);
    if (deep !== undefined)
      throw new SimulatorError(`scene: placements[${deep}].config: ${TOO_DEEP}`, {
        rule: "scene field",
        placement: deep,
      });
  }
  const value = typeof json === "string" ? (JSON.parse(json) as unknown) : json;
  const o = object(value, "", ["abi", "panel", "start_unix_ms", "utc_offset_s", "ticks", "assets", "placements"]);
  if (o.abi !== "0.1" && o.abi !== "0.2" && o.abi !== "0.3")
    throw new SimulatorError(`scene: abi is ${JSON.stringify(o.abi)}, expected "0.1", "0.2" or "0.3"`, {
      rule: "scene field",
    });
  const abi = o.abi;
  const panel = object(o.panel, "panel", ["width", "height"]);
  const ticks = list(o.ticks, "ticks").map((t, i) => int(t, `ticks[${i}]`, 0));
  ticks.forEach((t, i) => {
    if (i > 0 && t <= (ticks[i - 1] as number))
      throw new SimulatorError("scene: ticks is not ascending", { rule: "scene field" });
  });
  return {
    abi,
    panel: {
      width: int(panel.width, "panel.width", 1, MAX_PANEL_SIDE),
      height: int(panel.height, "panel.height", 1, MAX_PANEL_SIDE),
    },
    startUnixMs: int(o.start_unix_ms, "start_unix_ms"),
    utcOffsetS: int(o.utc_offset_s, "utc_offset_s"),
    ticks,
    assets: list(o.assets, "assets").map((a, i) => {
      const p = `assets[${i}]`;
      const e = object(a, p, ["name", "file", "width", "height", "frames"]);
      const width = int(e.width, `${p}.width`, 1, MAX_ASSET_SIDE);
      const height = int(e.height, `${p}.height`, 1, MAX_ASSET_SIDE);
      const frames = int(e.frames, `${p}.frames`, 1);
      if (frames > Math.floor(MAX_ASSET_BYTES / (width * height * 3)))
        throw new SimulatorError(`scene: ${p}: width * height * frames * 3 is over ${MAX_ASSET_BYTES} bytes`, {
          rule: "scene field",
        });
      return {
        name: text(e.name, `${p}.name`),
        file: text(e.file, `${p}.file`),
        width,
        height,
        frames,
      };
    }),
    placements: list(o.placements, "placements").map((a, i) => {
      const p = `placements[${i}]`;
      const e = object(
        a,
        p,
        abi === "0.3"
          ? ["module", "x", "y", "width", "height", "z", "opacity", "config", "seed", "store"]
          : ["module", "x", "y", "width", "height", "z", "opacity", "config", "seed"],
      );
      let store: Record<string, string> | undefined;
      if (abi === "0.3") {
        const st = e.store;
        if (typeof st !== "object" || st === null || Array.isArray(st))
          throw new SimulatorError(`scene: ${p}.store is not an object of strings`, { rule: "scene field" });
        for (const [k, v] of Object.entries(st))
          if (typeof v !== "string")
            throw new SimulatorError(`scene: ${p}.store.${k} is not a string`, { rule: "scene field" });
        try {
          createStore(st as Record<string, string>);
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          throw new SimulatorError(`scene: ${p}.store: ${detail}`, { rule: "scene field", cause });
        }
        store = st as Record<string, string>;
      }
      const config = e.config;
      if (typeof config !== "object" || config === null || Array.isArray(config))
        throw new SimulatorError(`scene: ${p}.config is not an object`, { rule: "scene field" });
      // JSON.parse reads 1e400 as Infinity and keeps an unpaired surrogate.
      try {
        canonicalConfig(config);
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new SimulatorError(`scene: ${p}.config: ${detail}`, { rule: "scene field", cause });
      }
      const seed = int(e.seed, `${p}.seed`, 1, 0xffffffff);
      return {
        module: text(e.module, `${p}.module`),
        x: int(e.x, `${p}.x`),
        y: int(e.y, `${p}.y`),
        width: int(e.width, `${p}.width`, 1, MAX_LAYER_SIDE),
        height: int(e.height, `${p}.height`, 1, MAX_LAYER_SIDE),
        z: int(e.z, `${p}.z`),
        opacity: int(e.opacity, `${p}.opacity`, 0, 255),
        config: config as Record<string, unknown>,
        seed,
        ...(store ? { initialStore: store } : {}),
      };
    }),
  };
}

/** One step of xorshift32 on 32 bits. */
export function xorshift32(x: number): number {
  let v = x >>> 0;
  v = (v ^ (v << 13)) >>> 0;
  v = (v ^ (v >>> 17)) >>> 0;
  v = (v ^ (v << 5)) >>> 0;
  return v;
}

/** The profile's `time_unix_ms` at tick `t`: `start + (t * 1000) / 60`, integer division. */
export function profileUnixMs(startUnixMs: number, t: number): bigint {
  return BigInt(startUnixMs) + (BigInt(t) * 1000n) / 60n;
}

/** The environment of the conformance profile. */
export function profileEnvironment(scene: ConformanceScene): Environment {
  return {
    time: (t) => ({ unixMs: profileUnixMs(scene.startUnixMs, t), offsetS: scene.utcOffsetS }),
    random: (index) => {
      let state = (scene.placements[index] as { seed: number }).seed >>> 0;
      return () => {
        state = xorshift32(state);
        return state;
      };
    },
  };
}

/** Runs a scene by the profile and returns a copy of the frame at each captured tick. */
export async function runConformance(
  scene: ConformanceScene,
  files: ConformanceFiles,
  options: { onLog?: (line: LogLine) => void } = {},
): Promise<{ tick: number; frame: Uint8Array }[]> {
  scene.placements.forEach(configOf);
  const loaded = new Map<string, LoadedModule>();
  for (const p of scene.placements) {
    if (loaded.has(p.module)) continue;
    const bytes = files.modules[p.module];
    if (!bytes)
      throw new SimulatorError(`conformance: no module named ${p.module}`, {
        rule: "conformance files",
        module: p.module,
      });
    loaded.set(p.module, await loadModule(bytes));
  }
  const assets = scene.assets.map((a) => {
    const bytes = files.assets[a.file];
    if (!bytes) throw new SimulatorError(`conformance: no asset file ${a.file}`, { rule: "conformance files" });
    return { name: a.name, width: a.width, height: a.height, frames: a.frames, bytes };
  });
  const sim = await createScene({
    panel: scene.panel,
    fonts: {
      1: parseFont(files.fonts[1]),
      2: parseFont(files.fonts[2]),
      ...(files.fonts[3] === undefined ? {} : { 3: parseFont(files.fonts[3]) }),
      ...(files.fonts[4] === undefined ? {} : { 4: parseHexFont(files.fonts[4]) }),
    },
    ...(options.onLog ? { onLog: options.onLog } : {}),
    assets,
    placements: scene.placements.map(({ initialStore, ...p }) => ({
      ...p,
      module: loaded.get(p.module) as LoadedModule,
      name: p.module,
      ...(scene.abi === "0.3" ? { store: createStore(initialStore ?? {}) } : {}),
    })),
    environment: profileEnvironment(scene),
  });
  const last = scene.ticks[scene.ticks.length - 1] ?? -1;
  const out: { tick: number; frame: Uint8Array }[] = [];
  for (let t = 0; t <= last; t++) {
    sim.step();
    if (scene.ticks.includes(t)) out.push({ tick: t, frame: sim.frame.slice() });
  }
  return out;
}

/** The SHA-256 of a frame's bytes, in lowercase hex. */
export async function frameSha256(frame: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", frame as BufferSource));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
