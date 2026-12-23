import { DECLARATIONS, IMPORT_MODULE } from "./abi.ts";
import { canonicalConfig } from "./config.ts";
import { Layer } from "./draw.ts";
import { SimulatorError } from "./errors.ts";
import type { Font } from "./font.ts";
import type { LoadedModule } from "./module.ts";
import { Motion } from "./motion.ts";
import { MAX_VALUE, Store, validKey } from "./store.ts";
import { decodeUtf8, encodeUtf8, MALFORMED } from "./utf8.ts";

export interface Asset {
  name: string;
  width: number;
  height: number;
  frames: number;
  /** Raw RGB, `width * height * 3 * frames` bytes. */
  bytes: Uint8Array;
}

export interface PlacementSpec {
  module: LoadedModule;
  /** The module's name, used in errors; defaults to `module <index>`. */
  name?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  opacity: number;
  config?: Record<string, unknown>;
  /** The placement's store (ABI 0.3), changed in place; an empty one of its own when omitted. */
  store?: Store;
}

export interface Environment {
  /** The time for a tick, read once per step (`0` for `pn_init`). */
  time(tick: number): { unixMs: bigint; offsetS: number };
  /** The random source of placement `index`: 32 random bits a call. */
  random(index: number): () => number;
}

export interface LogLine {
  tick: number;
  placement: number;
  level: "debug" | "info" | "warn" | "error";
  text: string;
}

export interface SceneInit {
  panel: { width: number; height: number };
  /** Fonts 3 and 4 are required for a placement whose module states 0.2 or later. */
  fonts: { 1: Font; 2: Font; 3?: Font; 4?: Font };
  /** Receives each line the log takes, after the call of `pn_init` or `pn_update` that wrote it. */
  onLog?: (line: LogLine) => void;
  assets: readonly Asset[];
  placements: readonly PlacementSpec[];
  environment: Environment;
}

export interface PlacementInfo {
  index: number;
  name: string;
  /** `pn_abi_version`: `(major << 16) | minor`. */
  abi: number;
  updateHz: number;
  /** The module's declared size. */
  declaredWidth: number;
  declaredHeight: number;
  /** The layer's size: the placement's own. */
  width: number;
  height: number;
}

interface Running {
  index: number;
  name: string;
  spec: PlacementSpec;
  layerWidth: number;
  layerHeight: number;
  /** What the draw calls write; the layer's size at first. */
  content: Layer;
  motion: Motion;
  allowance: number;
  lines: LogLine[];
  init: () => void;
  update: (tick: bigint) => void;
}

/** The document's size bounds: panel, layer and asset sides, and an asset's length in bytes. */
export const MAX_PANEL_SIDE = 16384;
export const MAX_LAYER_SIDE = 4096;
export const MAX_ASSET_SIDE = 4096;
export const MAX_ASSET_BYTES = 2147483647;

const isSide = (n: unknown, max: number): boolean =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= max;

function checkSize(size: { width: number; height: number }, max: number, field: string, placement?: number): void {
  for (const k of ["width", "height"] as const) {
    if (!isSide(size[k], max))
      throw new SimulatorError(`scene: ${field}.${k} is ${size[k]}, not an integer from 1 to ${max}`, {
        rule: "scene",
        placement,
      });
  }
}

/** @internal The canonical bytes of a placement's config, the error naming it. */
export function configOf(spec: { config?: Record<string, unknown> }, index: number): Uint8Array {
  try {
    return canonicalConfig(spec.config ?? {});
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new SimulatorError(`scene: placements[${index}].config: ${detail}`, {
      rule: "config",
      placement: index,
      cause,
    });
  }
}

export class Scene {
  readonly panel: { width: number; height: number };
  readonly frame: Uint8Array;
  readonly placements: readonly PlacementInfo[];
  #tick = -1;
  #failed: SimulatorError | undefined;
  #time = { unixMs: 0n, offsetS: 0 };
  readonly #runs: Running[];
  readonly #order: Running[];
  readonly #env: Environment;
  readonly #onLog: ((line: LogLine) => void) | undefined;

  /** @internal use `createScene`. */
  constructor(
    panel: { width: number; height: number },
    runs: Running[],
    env: Environment,
    onLog?: (line: LogLine) => void,
  ) {
    this.#onLog = onLog;
    this.panel = { width: panel.width, height: panel.height };
    this.frame = new Uint8Array(panel.width * panel.height * 3);
    this.#runs = runs;
    this.#env = env;
    this.#order = [...runs].sort((a, b) => a.spec.z - b.spec.z || a.index - b.index);
    this.placements = runs.map((r) => ({
      index: r.index,
      name: r.name,
      abi: r.spec.module.abi,
      updateHz: r.spec.module.updateHz,
      declaredWidth: r.spec.module.width,
      declaredHeight: r.spec.module.height,
      width: r.layerWidth,
      height: r.layerHeight,
    }));
  }

  /** The tick last run, -1 before the first. */
  get tick(): number {
    return this.#tick;
  }

  /** The tick being run, 0 during `pn_init`. @internal */
  get now(): number {
    return Math.max(this.#tick, 0);
  }

  /** The time of the tick being run. @internal */
  get time(): { unixMs: bigint; offsetS: number } {
    return this.#time;
  }

  /** Calls `pn_init` of every placement in the given order and composes tick 0's layers. @internal */
  init(): void {
    this.#time = this.#env.time(0);
    for (const r of this.#runs) this.#call(r, "pn_init", 0, () => r.init());
    this.#compose();
  }

  /**
   * Runs the next tick (from 0). Given `tick`, an integer never lower than the next one, it runs that tick instead:
   * the ticks between are not run, and the due rule applies at that tick as written.
   */
  step(tick?: number): void {
    if (this.#failed) throw this.#failed;
    const next = this.#tick + 1;
    const t = tick ?? next;
    if (!Number.isSafeInteger(t) || t < next)
      throw new SimulatorError(`step: tick ${String(t)} is not an integer of at least ${next}`, {
        rule: "step",
        tick: next,
      });
    this.#time = this.#env.time(t);
    // At every multiple of 60 after the last tick run, up to this one, before the updates, an allowance gains 1.
    const gained = Math.floor(t / 60) - Math.floor(Math.max(this.#tick, 0) / 60);
    this.#tick = t;
    if (gained > 0) for (const r of this.#runs) r.allowance = Math.min(16, r.allowance + gained);
    for (const r of this.#order) {
      const hz = r.spec.module.updateHz;
      if (t === 0 || (hz > 0 && bucket(t, hz) !== bucket(t - 1, hz)))
        this.#call(r, "pn_update", t, () => r.update(BigInt(t)));
    }
    this.#compose();
  }

  #call(r: Running, name: string, tick: number, f: () => void): void {
    let failed: SimulatorError | undefined;
    try {
      f();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      failed = this.#failed = new SimulatorError(
        `placement ${r.index} (${r.name}) failed in ${name} at tick ${tick}: ${detail}`,
        {
          rule: cause instanceof SimulatorError ? cause.rule : "trap",
          placement: r.index,
          module: r.name,
          export: name,
          tick,
          cause,
        },
      );
    }
    // The lines of the call are handed over after it has returned or trapped, never inside it.
    const lines = r.lines.splice(0);
    if (this.#onLog) for (const line of lines) this.#onLog(line);
    if (failed) throw failed;
  }

  /** The document's composition: the content's window at the tick, layers in ascending z, integer formula, over black. */
  #compose(): void {
    const { width: pw, height: ph } = this.panel;
    const f = this.frame;
    const t = this.now;
    f.fill(0);
    for (const r of this.#order) {
      const { content, layerWidth: lw, layerHeight: lh } = r;
      const { x, y } = r.spec;
      const opacity = Math.floor((r.spec.opacity * r.motion.level(t) + 127) / 255);
      const pos = r.motion.position(t, content.width, content.height);
      const x0 = Math.max(0, -x);
      const x1 = Math.min(lw - 1, pw - 1 - x);
      for (let j = Math.max(0, -y); j <= Math.min(lh - 1, ph - 1 - y); j++) {
        const cy = (((j - pos.y) % content.height) + content.height) % content.height;
        for (let i = x0; i <= x1; i++) {
          const cx = (((i - pos.x) % content.width) + content.width) % content.width;
          const s = (cy * content.width + cx) * 4;
          const a = Math.floor(((content.data[s + 3] as number) * opacity + 127) / 255);
          const o = ((y + j) * pw + (x + i)) * 3;
          for (let c = 0; c < 3; c++) {
            f[o + c] = Math.floor(((content.data[s + c] as number) * a + (f[o + c] as number) * (255 - a) + 127) / 255);
          }
        }
      }
    }
  }
}

const LEVELS = ["debug", "info", "warn", "error"] as const;

const bucket = (t: number, hz: number): bigint => (BigInt(t) * BigInt(hz)) / 60n;

// Six parameters, the most an import of the table takes.
type Import = (a: number, b: number, c: number, d: number, e: number, f: number) => unknown;

/** While `declaration` names a running declaration, the imports refuse and record the first one called. */
interface Gate {
  declaration: string | undefined;
  refused: string | undefined;
}

function gated(imports: Record<string, Import>, gate: Gate): Record<string, Import> {
  const out: Record<string, Import> = {};
  for (const [name, f] of Object.entries(imports)) {
    out[name] = (a, b, c, d, e, g) => {
      if (gate.declaration === undefined) return f(a, b, c, d, e, g);
      gate.refused ??= name;
      throw new SimulatorError(`declarations: ${name} was called while ${gate.declaration} ran`, {
        rule: "declarations",
      });
    };
  }
  return out;
}

/**
 * Calls the four declarations on a placement's instance, in the table's order, and holds each answer to the loaded
 * module's before the next is called.
 */
function declareOn(
  instance: WebAssembly.Instance,
  module: LoadedModule,
  gate: Gate,
  index: number,
  name: string,
): void {
  const loaded = [module.abi, module.updateHz, module.width, module.height];
  for (const [i, declaration] of DECLARATIONS.entries()) {
    const context = { rule: "declarations", placement: index, module: name, export: declaration };
    const failed = (cause: unknown): SimulatorError => {
      const detail = cause instanceof Error ? cause.message : String(cause);
      // The refused import is named even if the module caught the exception or threw something else after it.
      const why = gate.refused === undefined ? detail : `${gate.refused} was called while ${declaration} ran`;
      return new SimulatorError(`placement ${index} (${name}) failed in ${declaration}: declarations: ${why}`, {
        ...context,
        cause,
      });
    };
    gate.declaration = declaration;
    let answer: number;
    try {
      answer = (instance.exports[declaration] as () => number)();
    } catch (cause) {
      throw failed(cause);
    }
    if (gate.refused !== undefined) throw failed(undefined);
    if (answer !== loaded[i])
      throw new SimulatorError(
        `placement ${index} (${name}): ${declaration} returned ${answer} on the placement's instance, the loaded module holds ${loaded[i]}`,
        context,
      );
  }
  gate.declaration = undefined;
}

/**
 * Builds a scene: instantiates every placement, gives it a layer of its size and calls the four declarations on its
 * instance, then calls `pn_init` of every placement in the given order.
 */
export async function createScene(init: SceneInit): Promise<Scene> {
  const { panel, assets, placements, environment } = init;
  checkSize(panel, MAX_PANEL_SIDE, "panel");
  for (const a of assets) {
    for (const field of ["width", "height"] as const) {
      if (!isSide(a[field], MAX_ASSET_SIDE))
        throw new SimulatorError(
          `scene: asset ${a.name}: ${field} is ${a[field]}, not an integer from 1 to ${MAX_ASSET_SIDE}`,
          { rule: "scene asset" },
        );
    }
    if (!Number.isSafeInteger(a.frames) || a.frames < 1)
      throw new SimulatorError(`scene: asset ${a.name}: frames must be an integer of at least 1`, {
        rule: "scene asset",
      });
    if (a.frames > Math.floor(MAX_ASSET_BYTES / (a.width * a.height * 3)))
      throw new SimulatorError(
        `scene: asset ${a.name}: ${a.width} * ${a.height} * 3 * ${a.frames} is over ${MAX_ASSET_BYTES} bytes`,
        { rule: "scene asset" },
      );
    if (a.bytes.length !== a.width * a.height * 3 * a.frames)
      throw new SimulatorError(
        `scene: asset ${a.name} has ${a.bytes.length} bytes, expected ${a.width} * ${a.height} * 3 * ${a.frames}`,
        { rule: "scene asset" },
      );
  }
  const assetNames = assets.map((asset) => ({ asset, name: encodeUtf8(asset.name) }));
  // Every placement is checked before the first is instantiated, so that a refused scene calls no widget.
  const configs = placements.map((spec, index) => {
    checkSize(spec, MAX_LAYER_SIDE, `placements[${index}]`, index);
    return configOf(spec, index);
  });
  const stores = new Map<Store, number>();
  for (const [index, spec] of placements.entries()) {
    if (!spec.store) continue;
    const other = stores.get(spec.store);
    if (other !== undefined)
      throw new SimulatorError(`scene: placements[${other}] and placements[${index}] are given one store`, {
        rule: "store",
        placement: index,
      });
    stores.set(spec.store, index);
  }
  for (const [index, spec] of placements.entries()) {
    const label = spec.name ?? `module ${index}`;
    for (const id of [3, 4] as const) {
      if (spec.module.abi >= 2 && !init.fonts[id])
        throw new SimulatorError(
          `scene: font ${id} is missing, placement ${index} (${label}) states ABI 0.2 or later`,
          {
            rule: "fonts",
            placement: index,
          },
        );
    }
  }
  const runs: Running[] = [];
  let scene: Scene | undefined;
  for (const [index, spec] of placements.entries()) {
    const name = spec.name ?? `module ${index}`;
    const run: Running = {
      index,
      name,
      spec,
      layerWidth: spec.width,
      layerHeight: spec.height,
      content: new Layer(spec.width, spec.height),
      motion: new Motion(),
      allowance: 16,
      lines: [],
      init: () => undefined,
      update: () => undefined,
    };
    const store = spec.store ?? new Store();
    const minor = spec.module.abi & 0xffff;
    const config = configs[index] as Uint8Array;
    const random = environment.random(index);
    const holder = { memory: undefined as unknown as WebAssembly.Memory };
    // Read afresh on every call: growing the memory replaces its buffer.
    const bytes = (ptr: number, len: number): Uint8Array => {
      const p = ptr >>> 0;
      const l = len >>> 0;
      const buf = holder.memory.buffer;
      if (p + l > buf.byteLength)
        throw new SimulatorError(`memory: the range ${p}..${p + l} is outside the ${buf.byteLength} bytes of memory`, {
          rule: "memory",
        });
      return new Uint8Array(buf, p, l);
    };
    const fontOf = (id: number): Font | undefined =>
      id === 1
        ? init.fonts[1]
        : id === 2
          ? init.fonts[2]
          : minor >= 2 && (id === 3 || id === 4)
            ? init.fonts[id]
            : undefined;
    const key = (ptr: number, len: number): { text: string; ok: boolean } => {
      const b = bytes(ptr, len);
      const ok = validKey(b);
      return { text: ok ? String.fromCharCode(...b) : "", ok };
    };
    const layer = {
      get width() {
        return run.layerWidth;
      },
      get height() {
        return run.layerHeight;
      },
    };
    const imports = {
      layer_width: () => layer.width,
      layer_height: () => layer.height,
      draw_fill: (c: number) => run.content.fill(c),
      draw_pixel: (x: number, y: number, c: number) => run.content.pixel(x, y, c),
      draw_line: (x0: number, y0: number, x1: number, y1: number, c: number) => run.content.line(x0, y0, x1, y1, c),
      draw_rect: (x: number, y: number, w: number, h: number, c: number, f: number) =>
        run.content.rect(x, y, w, h, c, f !== 0),
      draw_circle: (cx: number, cy: number, r: number, c: number, f: number) =>
        run.content.circle(cx, cy, r, c, f !== 0),
      draw_text: (font: number, x: number, y: number, ptr: number, len: number, c: number) => {
        const text = bytes(ptr, len);
        const f = fontOf(font);
        return f ? run.content.text(f, x, y, decodeUtf8(text), c, true) : -1;
      },
      text_width: (font: number, ptr: number, len: number) => {
        const text = bytes(ptr, len);
        const f = fontOf(font);
        return f ? run.content.text(f, 0, 0, decodeUtf8(text), 0, false) : -1;
      },
      font_height: (font: number) => fontOf(font)?.cellHeight ?? -1,
      draw_image: (nptr: number, nlen: number, frame: number, x: number, y: number) => {
        const wanted = bytes(nptr, nlen);
        const found = assetNames.find(
          (a) => a.name.length === wanted.length && a.name.every((b, i) => b === wanted[i]),
        );
        if (!found) return -1;
        const a = found.asset;
        if (frame < 0 || frame >= a.frames) return -2;
        run.content.image(a.bytes, frame * a.width * a.height * 3, a.width, a.height, x, y);
        return 0;
      },
      config_len: () => config.length,
      config_read: (ptr: number, cap: number) => {
        if (cap < 0) return 0;
        const dst = bytes(ptr, cap);
        const n = Math.min(cap, config.length);
        dst.set(config.subarray(0, n));
        return n;
      },
      time_unix_ms: () => BigInt.asIntN(64, (scene as Scene).time.unixMs),
      time_utc_offset_s: () => (scene as Scene).time.offsetS,
      random_u32: () => random(),
      layer_content: (w: number, h: number) => {
        const lw = run.layerWidth;
        const lh = run.layerHeight;
        if (w < lw || h < lh || w > MAX_LAYER_SIDE || h > MAX_LAYER_SIDE || w * h > Math.max(32768, lw * lh)) return -1;
        run.content = new Layer(w, h);
        run.motion.reset();
        return 0;
      },
      layer_scroll: (vx: number, vy: number) =>
        run.motion.scroll(vx, vy, (scene as Scene).now, run.content.width, run.content.height),
      layer_fade: (level: number, ticks: number) => run.motion.fade(level, ticks, (scene as Scene).now),
      kv_get: (kptr: number, klen: number, ptr: number, cap: number) => {
        const k = key(kptr, klen);
        const dst = bytes(ptr, cap);
        if (!k.ok) return -2;
        const v = store.get(k.text);
        if (!v) return -1;
        dst.set(v.subarray(0, Math.min(cap, v.length)));
        return v.length;
      },
      kv_set: (kptr: number, klen: number, ptr: number, len: number) => {
        const k = key(kptr, klen);
        const v = bytes(ptr, len);
        if (!k.ok) return -2;
        if (len > MAX_VALUE) return -3;
        return store.set(k.text, v);
      },
      kv_delete: (kptr: number, klen: number) => {
        const k = key(kptr, klen);
        if (!k.ok) return -2;
        return store.delete(k.text) ? 0 : -1;
      },
      log: (level: number, ptr: number, len: number) => {
        const raw = bytes(ptr, len);
        if (level < 0 || level > 3) return -2;
        if (len > 256) return -3;
        const points = decodeUtf8(raw);
        if (points.includes(MALFORMED)) return -3;
        if (run.allowance === 0) return -1;
        run.allowance -= 1;
        const text = points.map((cp) => (cp < 0x20 || cp === 0x7f ? " " : String.fromCodePoint(cp))).join("");
        run.lines.push({ tick: (scene as Scene).now, placement: index, level: LEVELS[level as 0 | 1 | 2 | 3], text });
        return 0;
      },
    };
    const gate: Gate = { declaration: undefined, refused: undefined };
    let instance: WebAssembly.Instance;
    try {
      instance = await WebAssembly.instantiate(spec.module.module, { [IMPORT_MODULE]: gated(imports, gate) });
    } catch (cause) {
      throw new SimulatorError(`placement ${index} (${name}) could not be instantiated: ${String(cause)}`, {
        rule: "instantiate",
        placement: index,
        module: name,
        cause,
      });
    }
    holder.memory = instance.exports.memory as WebAssembly.Memory;
    declareOn(instance, spec.module, gate, index, name);
    run.init = instance.exports.pn_init as () => void;
    run.update = instance.exports.pn_update as (tick: bigint) => void;
    runs.push(run);
  }
  scene = new Scene(panel, runs, environment, init.onLog);
  scene.init();
  return scene;
}
